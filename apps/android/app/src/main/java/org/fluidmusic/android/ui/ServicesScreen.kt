package org.fluidmusic.android.ui

import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.HorizontalDivider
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
import org.fluidmusic.android.data.Blocked
import org.fluidmusic.android.data.Service
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.ServicePrefs
import org.fluidmusic.android.data.addedServices
import org.fluidmusic.android.data.blockedText
import org.fluidmusic.android.data.hasKey
import org.fluidmusic.android.data.prefs
import org.fluidmusic.android.data.serviceOf
import org.fluidmusic.android.data.servicesToAdd
import org.fluidmusic.android.data.withService

// Settings › Services: every outside service, with a switch each, a page of
// settings for each one, and Add a service for the ones you removed.

private val READY = Color(0xFF30D158)
private val WAIT = Color(0xFFFFB340)

@Composable
private fun ServiceTile(s: Service, size: androidx.compose.ui.unit.Dp = 36.dp) {
    Box(Modifier.size(size).background(Color(s.color), RoundedCornerShape(size * .26f)), contentAlignment = Alignment.Center) {
        T(s.name.take(1), (size.value * .44f).sp, FontWeight.ExtraBold, Color.White)
    }
}

/** "Ready", or why the service can't answer right now. */
@Composable
private fun statusOf(s: Service): Pair<String, Color> {
    val p = LocalApp.current.settings.prefs(s.id)
    if (p.added && p.on && s.keyHelp != null && !p.hasKey) return "Needs its client ID and secret" to WAIT
    val b = serviceBlocked(s.id) ?: return "Ready" to READY
    return when (b) {
        Blocked.Off -> "Off" to P.pal.muted.color()
        else -> blockedText(b, s.name) to WAIT
    }
}

@Composable
fun ServicesSection() {
    val app = LocalApp.current
    var open by remember { mutableStateOf<String?>(null) }
    var adding by remember { mutableStateOf(false) }
    var plugin by remember { mutableStateOf<String?>(null) }
    BackHandler(enabled = open != null || adding || plugin != null) { open = null; adding = false; plugin = null }
    if (app.inDecoy) {
        Muted("Services aren't used in this mode.", modifier = Modifier.padding(vertical = 14.dp))
        return
    }
    val svc = open?.let(::serviceOf)
    when {
        svc != null -> ServicePage(svc) { open = null }
        adding -> AddService { id -> adding = false; if (id != null) open = id }
        plugin != null -> FreeDownloads(plugin) { plugin = it }
        else -> ServiceList(onOpen = { open = it }, onAdd = { adding = true }, onPlugin = { plugin = it })
    }
}

@Composable
private fun ServiceList(onOpen: (String) -> Unit, onAdd: () -> Unit, onPlugin: (String?) -> Unit) {
    val app = LocalApp.current
    val st = app.settings
    Muted(
        "What your library can use besides your own music. Each one goes through your library (on this phone or your server), and every lookup is listed in Privacy.",
        modifier = Modifier.padding(top = 12.dp, bottom = 6.dp),
    )
    // Your own library is always there.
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
    st.addedServices().forEach { s ->
        val p = st.prefs(s.id)
        val (status, color) = statusOf(s)
        Row(Modifier.fillMaxWidth().tappable { onOpen(s.id) }.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            ServiceTile(s)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f).padding(end = 8.dp)) {
                T(s.name, 15.sp, FontWeight.SemiBold, maxLines = 1)
                Muted("${s.line} · ${s.caps.joinToString(", ")}", 12.sp, maxLines = 2)
                T(status, 12.sp, FontWeight.SemiBold, color, maxLines = 2)
            }
            Toggle(p.on, "Use ${s.name}") { app.updateSettings { it.withService(s.id) { x -> x.copy(on = !x.on) } } }
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, "${s.name} settings", tint = P.pal.muted.color())
        }
        HorizontalDivider(color = P.pal.line.color())
    }
    Spacer(Modifier.height(14.dp))
    if (st.servicesToAdd().isNotEmpty()) Btn("Add a service", primary = true) { onAdd() }
    else Muted("Every service FluidMusic offers is in your list.", 12.sp)
    FreeDownloads(null, onPlugin)
    Spacer(Modifier.height(6.dp))
    Muted("Playlists and likes from Spotify, YouTube, Apple Music and others come in through Settings › Import.", 12.sp, Modifier.padding(top = 8.dp, bottom = 10.dp))
}

@Composable
internal fun BackTo(label: String, onBack: () -> Unit) {
    Row(
        Modifier.tappable(RoundedCornerShape(18.dp)) { onBack() }.padding(end = 12.dp, top = 10.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, null, tint = P.pal.accentInk.color())
        T(label, 15.sp, FontWeight.SemiBold, P.pal.accentInk.color())
    }
}

/** One service: what it does, what it sends, its switches, and Remove. */
@Composable
private fun ServicePage(s: Service, onBack: () -> Unit) {
    val app = LocalApp.current
    val p = app.settings.prefs(s.id)
    fun set(f: (ServicePrefs) -> ServicePrefs) = app.updateSettings { it.withService(s.id, f) }
    val (status, color) = statusOf(s)
    BackTo("Services", onBack)
    Row(Modifier.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        ServiceTile(s, 48.dp)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            T(s.name, 20.sp, FontWeight.ExtraBold)
            T(status, 13.sp, FontWeight.SemiBold, color)
        }
    }
    Muted(s.what, 14.sp)
    FlowRow(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        s.caps.forEach { c ->
            T(c, 11.sp, FontWeight.SemiBold, P.pal.ink2.color(), modifier = Modifier.background(P.pal.ctl.color(), RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp))
        }
    }
    Spacer(Modifier.height(6.dp))
    SetRow("Use ${s.name}", if (p.on) "On" else "Off. Nothing is looked up.") { Toggle(p.on, "Use ${s.name}") { set { it.copy(on = !it.on) } } }
    if (s.searchable) SetRow("Use in search", "Include it when you search") { Toggle(p.search, "Use in search") { set { it.copy(search = !it.search) } } }
    if (s.homeShelves) SetRow(
        "Suggestions on Home",
        if (s.id == ServiceIds.RADIO) "Your favourite and popular stations on Home" else "New to you, and new songs in your mixes",
    ) { Toggle(p.home, "Suggestions on Home") { set { it.copy(home = !it.home) } } }
    if (s.keyHelp != null) KeyFields(s, p) { id, secret -> set { it.copy(clientId = id, clientSecret = secret) } }
    SetRow("What it sends", s.sends + " It goes through your library, never straight from this app.")
    when (s.id) {
        ServiceIds.FREE -> SetRow("Try it", "Search free songs") { Btn("Search") { Nav.go(Route.Search()) } }
        ServiceIds.RADIO -> SetRow("Try it", "Browse stations") { Btn("Open Radio") { Nav.tab(Route.Radio) } }
        ServiceIds.PODCASTS -> SetRow("Try it", "Find a show") { Btn("Open Podcasts") { Nav.tab(Route.Podcasts) } }
        ServiceIds.YOUTUBE, ServiceIds.SPOTIFY, ServiceIds.SOUNDCLOUD -> SetRow("Try it", "Search for a song") { Btn("Search") { Nav.go(Route.Search()) } }
    }
    SetRow("Remove from your list", "Turns it off and hides it here. Add it back with Add a service.", divider = false) {
        Btn("Remove", danger = true) {
            set { it.copy(added = false, on = false) }
            app.showToast("${s.name} removed")
            onBack()
        }
    }
}

/** Client ID and secret, kept in your profile (encrypted, and synced like your other settings). */
@Composable
private fun KeyFields(s: Service, p: ServicePrefs, save: (String, String) -> Unit) {
    var id by remember(s.id) { mutableStateOf(p.clientId) }
    var secret by remember(s.id) { mutableStateOf(p.clientSecret) }
    Column(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        T("Client ID and secret", 15.sp, FontWeight.SemiBold)
        Muted(s.keyHelp ?: "", 13.sp)
        if (LocalTv.current) {
            TvTextField(id, { id = it.trim().take(200) }, "Client ID")
            TvTextField(secret, { secret = it.trim().take(200) }, "Client secret")
        } else {
            Field(id, { id = it.trim().take(200) }, "Client ID")
            Field(secret, { secret = it.trim().take(200) }, "Client secret", password = true)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Btn("Save", primary = true, enabled = id != p.clientId || secret != p.clientSecret) { save(id, secret) }
            if (p.hasKey) Btn("Clear") { id = ""; secret = ""; save("", "") }
        }
        Muted("Kept in your profile, encrypted, and synced to your other devices like your other settings. Sent only to your library, which uses it to search.", 12.sp)
    }
    HorizontalDivider(color = P.pal.line.color())
}

/** The services you removed, to add back. */
@Composable
private fun AddService(onDone: (String?) -> Unit) {
    val app = LocalApp.current
    BackTo("Services") { onDone(null) }
    T("Add a service", 20.sp, FontWeight.ExtraBold, modifier = Modifier.padding(vertical = 10.dp))
    Muted("YouTube works straight away. Spotify and SoundCloud need a free client ID and secret from their developer sites, which you paste in after adding them.", 13.sp, Modifier.padding(bottom = 6.dp))
    app.settings.servicesToAdd().forEach { s ->
        Row(Modifier.fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            ServiceTile(s)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f).padding(end = 8.dp)) {
                T(s.name, 15.sp, FontWeight.SemiBold)
                Muted("${s.line} · ${s.caps.joinToString(", ")}", 12.sp)
            }
            Btn("Add", primary = true) {
                app.updateSettings { it.withService(s.id) { x -> x.copy(added = true, on = true) } }
                app.showToast("${s.name} added")
                onDone(s.id)
            }
        }
        HorizontalDivider(color = P.pal.line.color())
    }
    Spacer(Modifier.height(10.dp))
}
