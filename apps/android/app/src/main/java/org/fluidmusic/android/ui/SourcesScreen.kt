package org.fluidmusic.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.GROUPED_PLUGINS
import org.fluidmusic.android.data.PluginList
import org.fluidmusic.android.data.PluginState
import org.fluidmusic.android.data.PluginView
import org.fluidmusic.android.data.SOURCE_GROUPS
import org.fluidmusic.android.data.Service
import org.fluidmusic.android.data.pluginStatus
import org.fluidmusic.android.data.prefs
import org.fluidmusic.android.data.serviceOf
import org.fluidmusic.android.data.withService

// Settings › Sources: everything FluidMusic can use besides your own music,
// in one list grouped by what it does. Services (switches in your profile)
// and plugins (run by your library) used to be two pages that overlapped;
// here each is one row, with its own page behind it. Same as the web app.

@Composable
fun SourcesSection() {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<PluginList?>(null) }
    var loadErr by remember { mutableStateOf("") }
    var svc by remember { mutableStateOf<String?>(null) }
    var plugin by remember { mutableStateOf<String?>(null) }
    var file by remember { mutableStateOf(false) }
    BackHandler(enabled = svc != null || plugin != null || file) { svc = null; plugin = null; file = false }
    suspend fun reload() {
        try {
            list = app.api!!.plugins()
            loadErr = ""
        } catch (e: Exception) {
            loadErr = if (e is ApiException && e.status == 404) "old" else e.message ?: "Couldn't load plugins"
        }
    }
    fun act(done: String? = null, f: suspend () -> Unit) {
        scope.launch {
            try {
                f()
                if (done != null) app.showToast(done)
            } catch (e: Exception) {
                app.showToast(e.message ?: "That didn't work")
            }
            reload()
        }
    }
    LaunchedEffect(app.api, app.inDecoy) { if (!app.inDecoy && app.api != null) reload() }
    if (app.inDecoy) {
        Muted("Sources aren't used in this mode.", modifier = Modifier.padding(vertical = 14.dp))
        return
    }
    val admin = app.conn?.local == true || app.me?.role == "admin"
    val l = list
    val s = svc?.let(::serviceOf)
    if (s != null) return ServicePage(s, "Sources") { svc = null }
    val cur = plugin?.let { id -> l?.installed?.firstOrNull { it.id == id } }
    if (cur != null) return PluginPage(cur, admin, ::act, "Sources") { plugin = null }
    if (file) return FromFile(::act, "Sources") { file = false }

    val st = app.settings
    Muted(
        "Everything FluidMusic can use besides your own music, grouped by what it does. Each one goes through your library, and every lookup is listed in Privacy.",
        modifier = Modifier.padding(top = 12.dp, bottom = 6.dp),
    )
    Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(36.dp).background(P.pal.accent.color(), RoundedCornerShape(9.dp)), contentAlignment = Alignment.Center) {
            T("F", 16.sp, FontWeight.ExtraBold, Color.White)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(if (app.conn?.local == true) "Music on this phone" else app.health?.name ?: "Your server", 15.sp, FontWeight.SemiBold, maxLines = 1)
            Muted("Your library · Play, Search, Sync", 12.sp, maxLines = 1)
        }
        Muted("Always on", 12.sp)
    }
    HorizontalDivider(color = P.pal.line.color())
    SOURCE_GROUPS.forEach { g ->
        // Added services first, then ones you can add; the same for plugins.
        val services = g.services.mapNotNull(::serviceOf)
        val svcRows = services.filter { st.prefs(it.id).added } + services.filter { !st.prefs(it.id).added }
        val plugIn = g.plugins.mapNotNull { id -> l?.installed?.firstOrNull { it.id == id } }
        val plugOut = g.plugins.mapNotNull { id -> l?.catalog?.firstOrNull { it.id == id } }
        if (svcRows.isEmpty() && plugIn.isEmpty() && plugOut.isEmpty()) return@forEach
        GroupHead(g.title, g.sub)
        svcRows.forEach { ServiceRow(it) { svc = it.id } }
        plugIn.forEach { p -> PluginRow(p, true, admin, ::act) { plugin = p.id } }
        plugOut.forEach { p ->
            PluginRow(p, false, admin, ::act) {
                // Open its page once it's installed, when it has settings to fill in.
                if (p.settings.isNotEmpty()) plugin = p.id
            }
        }
    }
    DownloadTools()
    if (l != null) {
        val fromFile = l.installed.filter { it.id !in GROUPED_PLUGINS }
        if (fromFile.isNotEmpty() || admin) {
            GroupHead(
                "Added from a file",
                "Plugins someone wrote for FluidMusic. Your library runs them in a sandbox, and each can only reach the sites it lists. They weren't reviewed here.",
            )
            fromFile.forEach { p -> PluginRow(p, true, admin, ::act) { plugin = p.id } }
            if (admin) Btn("Install from a file…", modifier = Modifier.padding(top = 10.dp)) { file = true }
        }
        if (!admin) Muted("Only an admin of this server can add or change the sources it runs, marked \"Ask an admin\".", 12.sp, Modifier.padding(top = 12.dp))
    } else if (loadErr == "old") {
        Muted("Your library needs updating to list free download sources, lyrics sites and playlist links here.", 12.sp, Modifier.padding(top = 12.dp))
    } else if (loadErr.isNotEmpty()) {
        Muted(loadErr, 12.sp, Modifier.padding(top = 12.dp))
    }
    Muted("Playlists and likes from Spotify, YouTube, Apple Music and others come in through Settings › Bring your music.", 12.sp, Modifier.padding(top = 12.dp, bottom = 10.dp))
}

@Composable
private fun GroupHead(title: String, sub: String) {
    T(title, 17.sp, FontWeight.ExtraBold, modifier = Modifier.padding(top = 20.dp, bottom = 2.dp))
    Muted(sub, 13.sp, Modifier.padding(bottom = 4.dp))
}

@Composable
private fun ServiceRow(s: Service, open: () -> Unit) {
    val app = LocalApp.current
    val p = app.settings.prefs(s.id)
    Row(
        Modifier.fillMaxWidth().then(if (p.added) Modifier.tappable { open() } else Modifier).padding(vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ServiceTile(s)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f).padding(end = 8.dp)) {
            T(s.name, 15.sp, FontWeight.SemiBold, maxLines = 1)
            if (p.added) {
                Muted("${s.line} · ${s.caps.joinToString(", ")}", 12.sp, maxLines = 2)
                val (status, color) = statusOf(s)
                T(status, 12.sp, FontWeight.SemiBold, color, maxLines = 2)
            } else {
                Muted(s.line, 12.sp, maxLines = 2)
            }
        }
        if (p.added) {
            Toggle(p.on, "Use ${s.name}") { app.updateSettings { it.withService(s.id) { x -> x.copy(on = !x.on) } } }
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, "${s.name} settings", tint = P.pal.muted.color())
        } else {
            Btn("Add", primary = true) {
                app.updateSettings { it.withService(s.id) { x -> x.copy(added = true, on = true) } }
                app.showToast("${s.name} added")
                open()
            }
        }
    }
    HorizontalDivider(color = P.pal.line.color())
}

@Composable
private fun PluginRow(p: PluginView, installed: Boolean, admin: Boolean, act: (String?, suspend () -> Unit) -> Unit, open: () -> Unit) {
    val app = LocalApp.current
    Row(
        Modifier.fillMaxWidth().then(if (installed) Modifier.tappable { open() } else Modifier).padding(vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PluginTile(p)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f).padding(end = 8.dp)) {
            T(p.name, 15.sp, FontWeight.SemiBold, maxLines = 1)
            if (installed) {
                Muted(p.perms.joinToString(" · "), 12.sp, maxLines = 2)
                StatusLine(p)
            } else {
                Muted(p.about, 12.sp, maxLines = 3)
            }
        }
        when {
            installed -> {
                if (pluginStatus(p).second == PluginState.Stopped && admin) {
                    Btn("Try again") { act("${p.name} is on again") { app.api!!.setPlugin(p.id, on = true) } }
                    Spacer(Modifier.width(6.dp))
                }
                Toggle(p.on, "Use ${p.name}") { if (admin) act(null) { app.api!!.setPlugin(p.id, on = !p.on) } }
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, "${p.name} settings", tint = P.pal.muted.color())
            }
            admin -> Btn("Add", primary = true) {
                act("${p.name} added") {
                    app.api!!.installPlugin(p.id)
                    open()
                }
            }
            else -> Muted("Ask an admin", 12.sp)
        }
    }
    HorizontalDivider(color = P.pal.line.color())
}

