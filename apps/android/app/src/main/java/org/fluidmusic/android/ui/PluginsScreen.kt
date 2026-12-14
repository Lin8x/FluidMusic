package org.fluidmusic.android.ui

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.PluginList
import org.fluidmusic.android.data.PluginState
import org.fluidmusic.android.data.PluginView
import org.fluidmusic.android.data.kindLabel
import org.fluidmusic.android.data.pluginStatus

// Settings › Plugins: what's installed, the catalog, and plugins from a file.
// Your server runs them in a sandbox; only an admin can add or change them.

private const val MAX_PLUGIN = 16L * 1024 * 1024
private val ON = Color(0xFF30D158)
private val WAIT = Color(0xFFFFB340)
private val BAD = Color(0xFFFF6961)

private fun colorOf(hex: String): Color = runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrDefault(Color(0xFF30B0C7))

@Composable
private fun PluginTile(p: PluginView, size: Dp = 36.dp) {
    Box(Modifier.size(size).background(colorOf(p.color), RoundedCornerShape(size * .26f)), contentAlignment = Alignment.Center) {
        T(p.name.take(1), (size.value * .44f).sp, FontWeight.ExtraBold, Color.White)
    }
}

@Composable
private fun StatusLine(p: PluginView, size: Int = 12) {
    val (text, st) = pluginStatus(p)
    val c = when (st) {
        PluginState.On -> ON
        PluginState.Off -> P.pal.muted.color()
        PluginState.Waiting -> WAIT
        PluginState.Stopped -> BAD
    }
    T(text, size.sp, FontWeight.SemiBold, c, maxLines = 3)
}

@Composable
private fun Perms(p: PluginView) {
    FlowRow(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        (listOf(kindLabel(p.kind)) + p.perms + (if (p.reviewed) "Comes with FluidMusic" else "From a file, not reviewed")).forEach { c ->
            T(c, 11.sp, FontWeight.SemiBold, P.pal.ink2.color(), modifier = Modifier.background(P.pal.ctl.color(), RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp))
        }
    }
}

@Composable
fun PluginsSection() {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<PluginList?>(null) }
    var loadErr by remember { mutableStateOf("") }
    var open by remember { mutableStateOf<String?>(null) }
    var page by remember { mutableStateOf("list") }
    BackHandler(enabled = open != null || page != "list") { open = null; page = "list" }
    suspend fun reload() {
        try {
            list = app.api!!.plugins()
            loadErr = ""
        } catch (e: Exception) {
            loadErr = if (e is ApiException && e.status == 404) "Your library needs updating to use plugins." else e.message ?: "Couldn't load plugins"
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
        Muted("Plugins aren't used in this mode.", modifier = Modifier.padding(vertical = 14.dp))
        return
    }
    val admin = app.conn?.local == true || app.me?.role == "admin"
    val l = list ?: return Muted(loadErr.ifEmpty { "Loading plugins…" }, modifier = Modifier.padding(vertical = 14.dp))
    val cur = open?.let { id -> l.installed.firstOrNull { it.id == id } }
    when {
        cur != null -> PluginPage(cur, admin, ::act) { open = null }
        page == "file" -> FromFile(::act) { page = "list" }
        page == "browse" -> {
            BackTo("Plugins") { page = "list" }
            T("Browse plugins", 20.sp, FontWeight.ExtraBold, modifier = Modifier.padding(vertical = 10.dp))
            Muted("Plugins that come with FluidMusic. Each was reviewed, and works without an account.", 13.sp)
            if (l.catalog.isEmpty()) Muted("You have them all.", modifier = Modifier.padding(vertical = 12.dp))
            l.catalog.forEach { p ->
                Column(Modifier.fillMaxWidth().padding(vertical = 12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        PluginTile(p)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f).padding(end = 8.dp)) {
                            T(p.name, 15.sp, FontWeight.SemiBold)
                            Muted(p.about, 12.sp)
                        }
                        if (admin) Btn("Add", primary = true) { act("${p.name} added") { app.api!!.installPlugin(p.id) } }
                    }
                    Perms(p)
                }
                HorizontalDivider(color = P.pal.line.color())
            }
            Spacer(Modifier.height(10.dp))
        }
        else -> {
            Muted(
                "Plugins add import tools, free music sources and lyrics sites. Your library runs them in a sandbox, each one can only reach the sites it lists, and every lookup is listed in Privacy." +
                    if (admin) "" else " Only an admin of this server can add or change them.",
                modifier = Modifier.padding(top = 12.dp, bottom = 6.dp),
            )
            if (l.installed.isEmpty()) Muted("No plugins yet.", modifier = Modifier.padding(vertical = 8.dp))
            l.installed.forEach { p ->
                Row(Modifier.fillMaxWidth().tappable { open = p.id }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    PluginTile(p)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f).padding(end = 8.dp)) {
                        T(p.name, 15.sp, FontWeight.SemiBold, maxLines = 1)
                        Muted("${kindLabel(p.kind)} · ${p.perms.joinToString(" · ")}", 12.sp, maxLines = 2)
                        StatusLine(p)
                    }
                    Toggle(p.on, "Use ${p.name}") { if (admin) act { app.api!!.setPlugin(p.id, on = !p.on) } }
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, "${p.name} details", tint = P.pal.muted.color())
                }
                HorizontalDivider(color = P.pal.line.color())
            }
            if (admin) {
                Spacer(Modifier.height(14.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Btn("Browse plugins", primary = true) { page = "browse" }
                    Btn("Install from a file") { page = "file" }
                }
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}

@Composable
private fun PluginPage(p: PluginView, admin: Boolean, act: (String?, suspend () -> Unit) -> Unit, backTo: String = "Plugins", onBack: () -> Unit) {
    val app = LocalApp.current
    val (_, st) = pluginStatus(p)
    BackTo(backTo, onBack)
    Row(Modifier.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        PluginTile(p, 48.dp)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            T(p.name, 20.sp, FontWeight.ExtraBold)
            Muted(p.version + if (p.by.isNotEmpty()) " · by ${p.by}" else "", 12.sp)
            StatusLine(p, 13)
        }
    }
    Muted(p.about, 14.sp)
    Perms(p)
    Spacer(Modifier.height(6.dp))
    SetRow("Use ${p.name}", if (admin) "For everyone who uses this library" else "Only an admin of this server can change this") {
        Toggle(p.on, "Use ${p.name}") { if (admin) act(null) { app.api!!.setPlugin(p.id, on = !p.on) } }
    }
    if (st == PluginState.Stopped && admin) {
        SetRow("It stopped after errors", "Turning it back on tries again.") { Btn("Try again") { act("${p.name} is on again") { app.api!!.setPlugin(p.id, on = true) } } }
    }
    if (p.settings.isNotEmpty()) {
        val vals = remember(p.id) { androidx.compose.runtime.mutableStateMapOf<String, String>().apply { p.settings.forEach { put(it.key, it.value ?: "") } } }
        Column(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            T("Settings", 15.sp, FontWeight.SemiBold)
            p.settings.forEach { f ->
                Muted(f.label + if (f.secret && f.set) " (saved, type to replace)" else "", 12.sp)
                Field(vals[f.key] ?: "", { if (admin) vals[f.key] = it.take(500) }, f.label, password = f.secret)
                f.help?.let { Muted(it, 12.sp) }
            }
            if (admin) Btn("Save", primary = true) {
                // Secrets left empty stay as they are.
                val out = p.settings.filter { !(it.secret && vals[it.key].isNullOrEmpty()) }.associate { it.key to (vals[it.key] ?: "") }
                act("Saved") { app.api!!.setPlugin(p.id, settings = out) }
            }
            Muted("Kept on your server only.", 12.sp)
        }
        HorizontalDivider(color = P.pal.line.color())
    }
    if (admin) {
        SetRow("Remove", if (p.reviewed) "You can add it back from Browse plugins." else "Deletes the plugin file from your server.", divider = false) {
            Btn("Remove", danger = true) {
                act("${p.name} removed") { app.api!!.removePlugin(p.id) }
                onBack()
            }
        }
    }
}

@Composable
private fun FromFile(act: (String?, suspend () -> Unit) -> Unit, onBack: () -> Unit) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    var file by remember { mutableStateOf<Pair<ByteArray, PluginView>?>(null) }
    fun read(uri: Uri) {
        busy = true
        err = ""
        file = null
        scope.launch {
            try {
                val bytes = withContext(Dispatchers.IO) {
                    ctx.contentResolver.openInputStream(uri)?.use { input ->
                        val out = java.io.ByteArrayOutputStream()
                        val buf = ByteArray(64 * 1024)
                        while (out.size() <= MAX_PLUGIN) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                        }
                        out.toByteArray()
                    } ?: throw IllegalStateException("Couldn't read that file")
                }
                if (bytes.size > MAX_PLUGIN) throw IllegalStateException("That file is too big for a plugin (more than 16 MB).")
                file = bytes to app.api!!.pluginFile(bytes, false).plugin
            } catch (e: Exception) {
                err = e.message ?: "Couldn't read that file"
            } finally {
                busy = false
            }
        }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> if (uri != null) read(uri) }
    BackTo("Plugins", onBack)
    T("Install a plugin from a file", 20.sp, FontWeight.ExtraBold, modifier = Modifier.padding(vertical = 10.dp))
    T(
        "Only install plugins from people you trust. A plugin from a file hasn't been reviewed. It runs in a sandbox on your server, can only reach the sites it lists, and is stopped if it runs too long, but it sees the searches, links and songs you give it.",
        13.sp,
        color = P.pal.ink2.color(),
        modifier = Modifier.fillMaxWidth().background(WAIT.copy(alpha = .14f), RoundedCornerShape(10.dp)).border(1.dp, WAIT.copy(alpha = .4f), RoundedCornerShape(10.dp)).padding(12.dp),
    )
    Spacer(Modifier.height(10.dp))
    Btn(if (busy) "Reading…" else "Choose a .wasm file", primary = true, enabled = !busy) {
        runCatching { pick.launch(arrayOf("application/wasm", "application/octet-stream", "*/*")) }.onFailure { err = "No file picker on this device" }
    }
    if (err.isNotEmpty()) T(err, 13.sp, color = BAD, modifier = Modifier.padding(top = 6.dp))
    val (bytes, p) = file ?: return Spacer(Modifier.height(12.dp))
    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp).border(1.dp, P.pal.accent.color(), RoundedCornerShape(10.dp)).padding(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            PluginTile(p, 44.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                T("Install ${p.name}?", 16.sp, FontWeight.Bold)
                Muted(p.version + if (p.by.isNotEmpty()) " · by ${p.by}" else "", 12.sp)
            }
        }
        Muted(p.about, 13.sp, Modifier.padding(top = 8.dp))
        T("It will be able to:", 13.sp, FontWeight.SemiBold, modifier = Modifier.padding(top = 10.dp))
        p.perms.forEach { Muted("• $it", 13.sp) }
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn("Install", primary = true) {
                act("${p.name} installed") { app.api!!.pluginFile(bytes, true) }
                onBack()
            }
            Btn("Cancel") { file = null }
        }
    }
}

/** Free download sources that run as plugins on your library, shown in Settings › Services. */
val FREE_DOWNLOADS = listOf("fma", "soundcloud-free", "nextcloud")

/**
 * Free Music Archive, SoundCloud free downloads and Nextcloud in Settings ›
 * Services: added from here, set up on the plugin's own page. Shows nothing
 * when the library has no plugins.
 */
@Composable
fun FreeDownloads(open: String?, setOpen: (String?) -> Unit) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<PluginList?>(null) }
    suspend fun reload() {
        list = runCatching { app.api?.plugins() }.getOrNull()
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
    LaunchedEffect(app.api) { if (!app.inDecoy && app.api != null) reload() }
    val l = list ?: return
    val admin = app.conn?.local == true || app.me?.role == "admin"
    val cur = open?.let { id -> l.installed.firstOrNull { it.id == id } }
    if (cur != null) {
        PluginPage(cur, admin, ::act, backTo = "Services") { setOpen(null) }
        return
    }
    if (open != null) LaunchedEffect(open) { setOpen(null) }
    val mine = FREE_DOWNLOADS.mapNotNull { id -> l.installed.firstOrNull { it.id == id } }
    val more = FREE_DOWNLOADS.mapNotNull { id -> l.catalog.firstOrNull { it.id == id } }
    if (mine.isEmpty() && more.isEmpty()) return
    T("Free downloads", 17.sp, FontWeight.ExtraBold, modifier = Modifier.padding(top = 18.dp, bottom = 4.dp))
    Muted(
        "Songs you can play and keep: free and Creative Commons music, SoundCloud tracks whose artist allows downloads, and the music in your own Nextcloud. They run as plugins on your library and show up in Search.",
        13.sp,
        Modifier.padding(bottom = 6.dp),
    )
    mine.forEach { p ->
        Row(Modifier.fillMaxWidth().tappable { setOpen(p.id) }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            PluginTile(p)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f).padding(end = 8.dp)) {
                T(p.name, 15.sp, FontWeight.SemiBold, maxLines = 1)
                StatusLine(p)
            }
            Toggle(p.on, "Use ${p.name}") { if (admin) act { app.api!!.setPlugin(p.id, on = !p.on) } }
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, "${p.name} settings", tint = P.pal.muted.color())
        }
        HorizontalDivider(color = P.pal.line.color())
    }
    more.forEach { p ->
        Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            PluginTile(p)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f).padding(end = 8.dp)) {
                T(p.name, 15.sp, FontWeight.SemiBold)
                Muted(p.about, 12.sp)
            }
            if (admin) Btn("Add", primary = true) {
                act("${p.name} added") {
                    app.api!!.installPlugin(p.id)
                    reload()
                    if (p.settings.isNotEmpty() && list?.installed?.any { it.id == p.id } == true) setOpen(p.id)
                }
            } else Muted("Ask an admin", 12.sp)
        }
        HorizontalDivider(color = P.pal.line.color())
    }
}
