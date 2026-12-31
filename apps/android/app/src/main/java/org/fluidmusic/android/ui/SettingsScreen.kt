package org.fluidmusic.android.ui

import org.fluidmusic.android.data.isRecovery
import org.fluidmusic.android.data.AppIcons
import org.fluidmusic.android.data.AppIcon
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.res.painterResource
import androidx.compose.foundation.Image
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.BackHandler
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Apps
import androidx.compose.material.icons.filled.Backup
import androidx.compose.material.icons.filled.Dns
import androidx.compose.material.icons.filled.Extension
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Palette
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.Icon
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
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
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.R
import org.fluidmusic.android.data.VISUAL_REACTS
import org.fluidmusic.android.data.Api
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.Backups
import org.fluidmusic.android.data.BackupPayload
import org.fluidmusic.android.data.ServerConn
import org.fluidmusic.android.data.Nearby
import org.fluidmusic.android.data.Sync
import org.fluidmusic.android.data.THEMES
import org.fluidmusic.android.data.THEME_PARTS
import org.fluidmusic.android.data.contrast
import org.fluidmusic.android.data.normaliseUrl
import org.fluidmusic.android.data.themeColors
import org.fluidmusic.android.data.validToken
import org.fluidmusic.android.data.CROSSFADES
import org.fluidmusic.android.data.PODCAST_SPEEDS
import org.fluidmusic.android.data.VISUAL_CHOICES
import org.fluidmusic.android.playback.Playback
import org.fluidmusic.android.data.speedLabel
import org.fluidmusic.vault.VaultException
import org.fluidmusic.vault.validateSecret

@Composable
internal fun SetRow(
    title: String,
    sub: String? = null,
    below: (@Composable () -> Unit)? = null,
    divider: Boolean = true,
    right: @Composable () -> Unit = {},
) {
    Column {
        Row(Modifier.fillMaxWidth().padding(top = 14.dp, bottom = if (below != null) 10.dp else 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(end = 12.dp)) {
                T(title, 15.sp, FontWeight.SemiBold)
                if (sub != null) Muted(sub)
            }
            right()
        }
        // A control that needs the full width, such as a segmented picker, sits under the title.
        if (below != null) Box(Modifier.padding(bottom = 14.dp)) { below() }
        if (divider) HorizontalDivider(color = P.pal.line.color())
    }
}

@Composable
private fun Err(text: String) {
    if (text.isNotEmpty()) T(text, 13.sp, color = Color(0xFFFF6961), modifier = Modifier.padding(top = 6.dp))
}

/** One entry in the settings list: a coloured icon tile, a title and a line under it. */
private data class SettingsEntry(val id: String, val title: String, val sub: String, val icon: ImageVector, val tint: Long)

/** Grouped the way Android and iOS system settings are. */
private fun settingsGroups(about: String, import: String): List<Pair<String, List<SettingsEntry>>> = listOf(
    "You" to listOf(
        SettingsEntry("Profile", "Profile", "Name, colour, photo and switching profiles", Icons.Filled.Person, 0xFF5E5CE6),
        SettingsEntry("Lock", "Lock and decoy", "PIN or password, and decoy mode", Icons.Filled.Lock, 0xFF8E8E93),
    ),
    "Listening" to listOf(
        SettingsEntry("Music", "Music folders", "Where FluidMusic finds your music", Icons.Filled.Folder, 0xFFFF9F0A),
        SettingsEntry("Playback", "Playback", "Quality, what plays next, gapless and crossfade", Icons.Filled.PlayArrow, 0xFFFF375F),
        SettingsEntry("Following", "Following", "Whose new songs Home shows, and how often to look for them", Icons.Filled.Person, 0xFFFF6B2C),
        SettingsEntry("Appearance", "Appearance", "Light or dark, theme, colours and the app icon", Icons.Filled.Palette, 0xFFBF5AF2),
        SettingsEntry("Services", "Sources", "YouTube, Spotify, free music, radio, podcasts, lyrics and plugins", Icons.Filled.Apps, 0xFF00B8A9),
        SettingsEntry("Import", import, "From Spotify, YouTube Music, SoundCloud and more", Icons.Filled.Download, 0xFFFF9F0A),
    ),
    "Your data" to listOf(
        SettingsEntry("Sync", "Sync", "Your likes and playlists on every device", Icons.Filled.Sync, 0xFF0A84FF),
        SettingsEntry("Backups", "Backups", "Encrypted copies of your profile", Icons.Filled.Backup, 0xFF30D158),
        SettingsEntry("Privacy", "Privacy", "Search and listening history, suggestions and lookups", Icons.Filled.Shield, 0xFF64D2FF),
    ),
    "Server and app" to listOf(
        SettingsEntry("Server", "Server", "Connection, devices and backup servers", Icons.Filled.Dns, 0xFF636366),
        SettingsEntry("About", about, "Version and updates", Icons.Filled.Info, 0xFF3D7DD8),
    ),
)

@Composable
private fun IconTile(icon: ImageVector, tint: Long, size: androidx.compose.ui.unit.Dp = 32.dp) {
    Box(Modifier.size(size).lit(Color(tint), RoundedCornerShape(size * .28f)), contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = Color.White, modifier = Modifier.size(size * .58f))
    }
}

/** A rounded card that holds a group of rows, like a group in system settings. */
@Composable
internal fun SettingsCard(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(P.pal.card.color())
            .border(1.dp, P.pal.line.color(), RoundedCornerShape(16.dp)).padding(horizontal = 16.dp),
    ) { content() }
}

@Composable
fun SettingsScreen(section: String?, sync: Sync, backups: Backups) {
    val app = LocalApp.current
    val decoy = app.inDecoy
    val groups = settingsGroups(stringResource(R.string.about_title), stringResource(R.string.bring_page))
        .map { (title, items) -> title to items.filter { !(decoy && (it.id == "Sync" || it.id == "Backups" || it.id == "Import" || it.id == "Music" || it.id == "Services")) } }
        .filter { it.second.isNotEmpty() }
    val all = groups.flatMap { it.second }
    // No section open shows the list; opening one drills in, and Back returns to the list.
    var cur by remember(section) { mutableStateOf(section?.replaceFirstChar { it.uppercase() }?.takeIf { id -> all.any { it.id == id } }) }
    BackHandler(enabled = cur != null) { cur = null }
    val open = all.firstOrNull { it.id == cur }
    Page {
        if (open == null) {
            item {
                T("Settings", 28.sp, FontWeight.ExtraBold)
                Spacer(Modifier.height(12.dp))
                app.activeProfile?.let { p ->
                    SettingsCard {
                        Row(
                            Modifier.fillMaxWidth().tappable(RoundedCornerShape(12.dp)) { cur = "Profile" }.padding(vertical = 14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Avatar(p, 56.dp)
                            Spacer(Modifier.width(14.dp))
                            Column(Modifier.weight(1f)) {
                                T(p.name, 18.sp, FontWeight.Bold, maxLines = 1)
                                Muted("Name, photo and profiles on this device", maxLines = 1)
                            }
                            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = P.pal.muted.color())
                        }
                    }
                }
            }
            groups.forEach { (title, items) ->
                item {
                    T(title, 13.sp, FontWeight.Bold, P.pal.ink2.color(), modifier = Modifier.padding(start = 4.dp, top = 20.dp, bottom = 8.dp))
                    SettingsCard {
                        items.forEachIndexed { i, e ->
                            Row(
                                Modifier.fillMaxWidth().tappable(RoundedCornerShape(12.dp)) { if (e.id == "Import") Nav.go(Route.Bring()) else cur = e.id }.padding(vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                IconTile(e.icon, e.tint)
                                Spacer(Modifier.width(14.dp))
                                Column(Modifier.weight(1f)) {
                                    T(e.title, 15.sp, FontWeight.SemiBold, maxLines = 1)
                                    Muted(e.sub, maxLines = 1)
                                }
                                if (e.id == "Server") app.health?.name?.let { Muted(it, maxLines = 1, modifier = Modifier.padding(start = 8.dp)) }
                                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = P.pal.muted.color())
                            }
                            if (i < items.lastIndex) HorizontalDivider(color = P.pal.line.color(), modifier = Modifier.padding(start = 46.dp))
                        }
                    }
                }
            }
        } else {
            item {
                Row(
                    Modifier.tappable(RoundedCornerShape(18.dp)) { cur = null }.padding(end = 12.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, null, tint = P.pal.accentInk.color())
                    T("Settings", 15.sp, FontWeight.SemiBold, P.pal.accentInk.color())
                }
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconTile(open.icon, open.tint, 40.dp)
                    Spacer(Modifier.width(12.dp))
                    T(open.title, 26.sp, FontWeight.ExtraBold)
                }
                Spacer(Modifier.height(12.dp))
            }
            item {
                SettingsCard {
                    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                        when (open.id) {
                            "Profile" -> ProfileSection()
                            "Lock" -> LockSection()
                            "Sync" -> SyncSection(sync)
                            "Backups" -> BackupsSection(backups)
                            "Appearance" -> AppearanceSection()
                            "Playback" -> PlaybackSection()
                            "Following" -> Column(Modifier.padding(vertical = 12.dp)) { FollowingSettings() }
                            "Privacy" -> PrivacySection()
                            "Services", "Plugins" -> SourcesSection()
                            "Music" -> Column(Modifier.padding(vertical = 10.dp)) {
                                Muted("The folders FluidMusic reads your music from. Files are read where they are and never moved or changed.", modifier = Modifier.padding(bottom = 8.dp))
                                MusicSources("settings")
                                SetRow("Hidden and deleted songs", "Voice memos, podcast episodes, audiobooks and sounds you moved out of your music, files you hid, and deleted songs kept from coming back.") {
                                    Btn("Open") { Nav.go(Route.Hidden) }
                                }
                                if (canManage(app)) {
                                    SetRow("Keep deleted songs from coming back", "Ticks that box for you whenever you delete a song, so downloads and synced folders don't add it again. You're still asked before anything is deleted.") {
                                        Toggle(app.settings.blockDeleted, "Keep deleted songs from coming back") { app.updateSettings { it.copy(blockDeleted = !it.blockDeleted) } }
                                    }
                                }
                            }
                            "Server" -> ServerSection()
                            "About" -> AboutSection()
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ProfileSection() {
    val app = LocalApp.current
    val p = app.activeProfile ?: return
    var name by remember(p.id) { mutableStateOf(p.name) }
    var color by remember(p.id) { mutableStateOf(p.color) }
    var photo by remember(p.id) { mutableStateOf(p.photo) }
    var err by remember { mutableStateOf("") }
    Row(Modifier.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Avatar(null, 72.dp, name.ifEmpty { p.name }, color, photo)
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (LocalTv.current) TvTextField(name, { name = it.take(40) }, "Name") else Field(name, { name = it.take(40) }, "Name")
            ColorSwatches(color) { color = it }
            PhotoPicker(photo != null) { photo = it }
        }
    }
    Err(err)
    Btn("Save", primary = true, enabled = !app.inDecoy && (name != p.name || color != p.color || photo != p.photo)) {
        err = when {
            name.isBlank() -> "Type a name first"
            app.profiles.any { it.id != p.id && it.name.equals(name.trim(), true) } -> "Someone on this device already uses that name"
            else -> ""
        }
        if (err.isEmpty()) runCatching { app.setPublic(name.trim(), color, photo); app.showToast("Profile saved") }
    }
    Spacer(Modifier.height(16.dp))
    SetRow("Profiles on this device", "Each profile has its own lock, decoy mode, likes and settings. Profiles stay on this device and your own servers.") {
        Btn("Switch profile") { app.switchProfile() }
    }
    if (!app.inDecoy) SetRow(
        "Remove my profile",
        if (app.profiles.size == 1) "This is the only profile. Add another one before removing it." else "Deletes your likes, playlists and settings from this device. Music on your server stays.",
    ) { Btn("Remove", danger = true, enabled = app.profiles.size > 1) { app.removeActiveProfile() } }
}

private val LOCK_AFTER = mapOf(1 to "1 min", 5 to "5 min", 60 to "1 hour", 0 to "Never")

@Composable
private fun LockSection() {
    val app = LocalApp.current
    val p = app.activeProfile ?: return
    if (app.active?.mode == "decoy") {
        SetRow("Lock now", "Playback keeps going while locked.") { Btn("Lock now") { app.lockNow() } }
        return
    }
    var kind by remember(p.id) { mutableStateOf(p.lock ?: "pin") }
    var secret by remember { mutableStateOf("") }
    var decoySecret by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    var decoyErr by remember { mutableStateOf("") }
    var rev by remember { mutableIntStateOf(0) }
    var decoyEditing by remember { mutableStateOf(false) }
    val decoyOn = remember(rev, app.active?.session) { app.decoyOn() }
    val kw = if (kind == "pin") "PIN" else "password"
    SetRow("Lock with", "A PIN uses numbers only. A password can use letters, numbers and symbols. Switching clears your old one and your decoy one.") {
        KindSeg(kind) { kind = it; secret = ""; err = "" }
    }
    Spacer(Modifier.height(10.dp))
    T("Your ${if (kind == "pin") "PIN" else "password"}", 15.sp, FontWeight.SemiBold)
    Muted(
        when {
            p.lock == kind -> "Set. Type a new one to change it." + if (decoyOn) " It has to be different from your decoy $kw." else ""
            p.lock != null -> "Now using a $kw. Set a new one to turn the lock back on."
            else -> "No lock yet. Anyone who uses this device can open your profile."
        },
    )
    Spacer(Modifier.height(8.dp))
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        SecretField(kind, secret, { secret = it })
        Btn("Save", primary = true, enabled = secret.isNotEmpty()) {
            val code = validateSecret(kind, secret)
            if (code.isNotEmpty()) {
                err = ruleText(code)
                return@Btn
            }
            err = try {
                app.setLock(kind, secret)
                secret = ""
                rev++
                app.showToast(if (p.lock != null) "Changed" else "Lock on")
                ""
            } catch (e: VaultException.DecoySame) {
                "It has to be different from your decoy $kw."
            } catch (e: Exception) {
                "Couldn't save"
            }
        }
    }
    Err(err)
    if (p.lock != null) {
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn("Lock now") { app.lockNow() }
            Btn("Turn off lock", danger = true) {
                app.setLock(null, null)
                rev++
                app.showToast("Lock off. Decoy mode is off too, because it needs a lock.")
            }
        }
        Muted("Playback keeps going while locked.", modifier = Modifier.padding(top = 6.dp))
        SetRow("Ask again after", "How long FluidMusic stays open after you leave it.") {
            Seg(LOCK_AFTER.values.toList(), LOCK_AFTER[app.lockAfter] ?: LOCK_AFTER.getValue(5)) { v -> app.changeLockAfter(LOCK_AFTER.entries.first { it.value == v }.key) }
        }
        if (!LocalTv.current) FingerprintSetting(p.id, kind = p.lock, rev = rev) { rev++ }
    }
    Spacer(Modifier.height(16.dp))
    SetRow(
        "Decoy mode",
        if (p.lock != null) "A second PIN or password opens FluidMusic with only the music you choose. Nothing on screen says it's a decoy."
        else "Decoy mode needs an app lock. Turn on the lock above first.",
    ) {
        Toggle(decoyOn || decoyEditing, "Decoy mode") {
            if (p.lock == null) return@Toggle app.showToast("Turn on the lock first. Decoy mode only works with a lock.")
            if (decoyOn) {
                app.setDecoy(null)
                decoyEditing = false
                rev++
                app.showToast("Decoy mode off")
            } else decoyEditing = !decoyEditing
        }
    }
    if (p.lock != null && (decoyOn || decoyEditing)) {
        Spacer(Modifier.height(10.dp))
        T("Decoy $kw", 15.sp, FontWeight.SemiBold)
        Muted(if (decoyOn) "Set. Type a new one to change it. It has to be different from your $kw." else "Now set a decoy $kw. It has to be different from your $kw.")
        Spacer(Modifier.height(8.dp))
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SecretField(kind, decoySecret, { decoySecret = it }, "Decoy $kw")
            Btn("Save", primary = true, enabled = decoySecret.isNotEmpty()) {
                val code = validateSecret(kind, decoySecret)
                if (code.isNotEmpty()) {
                    decoyErr = ruleText(code)
                    return@Btn
                }
                decoyErr = try {
                    app.setDecoy(decoySecret)
                    decoySecret = ""
                    decoyEditing = false
                    rev++
                    app.showToast(if (decoyOn) "Decoy $kw changed" else "Decoy mode on")
                    ""
                } catch (e: VaultException.DecoySame) {
                    "It has to be different from your $kw."
                } catch (e: Exception) {
                    "Couldn't save"
                }
            }
        }
        Err(decoyErr)
    }
    val decoyData = remember(rev, decoyOn) { if (decoyOn) app.readDecoyData() else null }
    if (decoyOn && decoyData != null) {
        SetRow("Preview decoy mode", "See exactly what someone sees with your decoy $kw. Nothing gets locked.") { Btn("Preview") { app.startPreview() } }
        val chosen = decoyData.show?.get(app.serverKey)?.toSet() ?: emptySet()
        Spacer(Modifier.height(10.dp))
        T("What decoy mode shows", 15.sp, FontWeight.SemiBold)
        Muted("${chosen.size} of ${app.albums.size} albums. Search, artists and the queue only show what's in the decoy.")
        app.albums.forEach { a ->
            Row(Modifier.fillMaxWidth().tappable {
                val n = if (a.id in chosen) chosen - a.id else chosen + a.id
                app.writeDecoyData(decoyData.copy(show = (decoyData.show ?: emptyMap()) + (app.serverKey to n.toList())))
                rev++
            }.padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                Checkbox(a.id in chosen, onCheckedChange = null)
                Cover(a.cover_track_id, a.title, 36.dp, 4.dp)
                Spacer(Modifier.width(10.dp))
                Column {
                    T(a.title, 14.sp, FontWeight.SemiBold, maxLines = 1)
                    Muted(a.album_artist ?: "Unknown artist", 12.sp, maxLines = 1)
                }
            }
        }
        SetRow("Look and settings in decoy mode", "Decoy mode has its own theme and settings.") {
            Btn("Copy my normal setup") {
                app.writeDecoyData(decoyData.copy(settings = app.data.settings))
                rev++
                app.showToast("Decoy mode now looks and plays like your normal mode. Its music stays separate.")
            }
        }
    }
}

/** For music on this device: the server that carries sync, server backups and Play on. */
@Composable
internal fun SyncServerPicker() {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var url by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    T("Sync server", 15.sp, FontWeight.SemiBold)
    Muted("Your music lives on this device. To sync, back up to a server and use Play on, connect a FluidMusic server here. Your music stays where it is.")
    val cur = app.syncServer
    if (cur != null) {
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            T(cur.name ?: cur.url, 14.sp, modifier = Modifier.weight(1f))
            Btn("Remove", danger = true) {
                if (app.data.sync != null) app.showToast("Turn off sync first") else app.chooseSyncServer(null)
            }
        }
        return
    }
    val tv = LocalTv.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 8.dp)) {
        if (tv) TvTextField(url, { url = it }, "Sync server address") else Field(url, { url = it }, "nas.home.lan:8920")
        if (tv) TvTextField(token, { token = it }, "Token from that server", password = true) else Field(token, { token = it.trim() }, "Token from that server", password = true)
        Btn("Connect") {
            val u = normaliseUrl(url)
            if (u.isEmpty() || !validToken(token)) {
                err = "Enter the server's address and a token from it."
                return@Btn
            }
            scope.launch {
                err = try {
                    val c = ServerConn(u, token.trim())
                    val hh = Api(c).health()
                    Api(c).me()
                    app.chooseSyncServer(c.copy(name = hh.name))
                    url = ""
                    token = ""
                    ""
                } catch (e: ApiException) {
                    "Could not connect"
                }
            }
        }
        Err(err)
    }
}

@Composable
private fun SyncSection(sync: Sync) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    val info = app.data.sync
    var devices by remember { mutableStateOf<List<Api.DeviceInfo>>(emptyList()) }
    var code by remember { mutableStateOf("") }
    var pending by remember { mutableStateOf<Sync.PendingLink?>(null) }
    var err by remember { mutableStateOf("") }
    LaunchedEffect(info?.id, info?.epoch) { devices = runCatching { sync.devices() }.getOrDefault(emptyList()) }
    val ctx = LocalContext.current
    val near = app.syncServer
    val nearby = app.conn?.local == true && app.active?.mode == "normal" && (if (near == null) info == null else near.self || near.nearby)
    var rev by remember { mutableIntStateOf(0) }
    LaunchedEffect(rev) { if (rev > 0) devices = runCatching { sync.devices() }.getOrDefault(devices) }
    var server by remember { mutableStateOf(false) }
    if (nearby && near?.nearby != true) NearbySync(sync) { rev++ }
    if (near?.nearby == true) {
        var stopping by remember { mutableStateOf(false) }
        SetRow(stringResource(R.string.near_with, near.name ?: ""), stringResource(R.string.near_withWhy)) {
            Btn(stringResource(R.string.near_stop), danger = true) { stopping = true }
        }
        if (stopping) Sheet(
            stringResource(R.string.near_stop), onClose = { stopping = false },
            yes = stringResource(R.string.near_stop) to {
                stopping = false
                app.scope.launch { Nearby(ctx.applicationContext, app, sync).leave() }
            },
            no = stringResource(R.string.btn_cancel) to { stopping = false },
        ) { Muted(stringResource(R.string.near_stopAsk, near.name ?: "")) }
    }
    if (app.conn?.local == true && !nearby) SyncServerPicker()
    if (nearby && near == null) {
        if (server) SyncServerPicker() else Btn(stringResource(R.string.near_server)) { server = true }
        return
    }
    if (near?.nearby != true || info == null) SetRow(
        stringResource(R.string.sync_this),
        stringResource(R.string.sync_thisWhy),
    ) {
        Toggle(info != null, stringResource(R.string.sync_this)) {
            if (info == null && app.syncApi == null) {
                app.showToast("Connect a sync server first")
                return@Toggle
            }
            scope.launch {
                runCatching {
                    if (info == null) return@runCatching sync.enable()
                    sync.disable()
                    if (near?.self == true) app.chooseSyncServer(null)
                }.onFailure { app.showToast(it.message ?: "Couldn't change sync") }
            }
        }
    }
    if (info == null) return
    val waiting = sync.status == "waiting"
    SetRow(
        when {
            sync.status == "syncing" -> "Syncing…"
            waiting -> stringResource(R.string.near_waiting, near?.name ?: "")
            info.lastError != null -> "Sync needs attention"
            else -> "Synced"
        },
        if (waiting) stringResource(R.string.near_waitingWhy) else info.lastError,
    ) {
        Btn("Sync now") { scope.launch { sync.syncNow(); devices = runCatching { sync.devices() }.getOrDefault(devices) } }
    }
    Spacer(Modifier.height(10.dp))
    if (devices.isNotEmpty()) T("Linked devices", 15.sp, FontWeight.SemiBold)
    var removing by remember { mutableStateOf<Api.DeviceInfo?>(null) }
    devices.forEach { d ->
        Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            T(d.name + if (d.id == info.device) " · This device" else "", 14.sp, modifier = Modifier.weight(1f))
            if (d.id != info.device && near?.nearby != true) Btn(stringResource(R.string.sync_remove), danger = true) { removing = d }
        }
    }
    removing?.let { d ->
        Sheet(
            stringResource(R.string.sync_remove), onClose = { removing = null },
            yes = stringResource(R.string.sync_remove) to {
                removing = null
                scope.launch {
                    runCatching { sync.revoke(d.id); Nearby(ctx.applicationContext, app, sync).forget(d.id) }.onFailure { app.showToast(it.message ?: "Couldn't remove it") }
                    devices = runCatching { sync.devices() }.getOrDefault(devices)
                }
            },
            no = stringResource(R.string.btn_cancel) to { removing = null },
        ) { Muted(stringResource(R.string.sync_removeAsk, d.name)) }
    }
    // The one the others sync through decides who's in, and adds devices above.
    if (near?.nearby == true) return
    if (near?.self == true) return
    // The words need a server that's still there when every device is gone.
    if (devices.isNotEmpty()) RecoveryWords(sync, devices.any { isRecovery(it.id) }) { rev++ }
    Spacer(Modifier.height(12.dp))
    T(stringResource(R.string.sync_another), 15.sp, FontWeight.SemiBold)
    Muted(stringResource(R.string.sync_anotherWhy))
    val link = pending
    if (link != null) {
        Column(Modifier.padding(vertical = 10.dp).border(1.dp, P.pal.accent.color(), RoundedCornerShape(10.dp)).padding(14.dp)) {
            T("Linking ${link.name}. Check that it shows this code:", 14.sp)
            T(link.verification, 26.sp, FontWeight.Bold)
            Muted("If the codes don't match, cancel: someone may be in the way.")
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn("The codes match", primary = true) {
                    scope.launch {
                        runCatching { sync.approve(link) }.onSuccess { pending = null; code = ""; app.showToast("${link.name} is linked") }
                            .onFailure { err = it.message ?: "Could not link" }
                    }
                }
                Btn("Cancel") { pending = null }
            }
        }
    } else {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(top = 8.dp)) {
            Box(Modifier.weight(1f)) {
                if (LocalTv.current) TvTextField(code, { code = it }, "Code from the other device") else Field(code, { code = it }, "Code, e.g. K7Q2-M9XD")
            }
            Btn("Link", enabled = code.trim().length >= 8) {
                scope.launch {
                    err = ""
                    runCatching { pending = sync.lookUp(code) }.onFailure { err = "That code isn't waiting on your server. Codes last 10 minutes." }
                }
            }
        }
    }
    Err(err)
}

@Composable
private fun BackupsSection(backups: Backups) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    val c = app.data.backups
    var pw by remember { mutableStateOf("") }
    var list by remember { mutableStateOf<List<Api.BackupItem>>(emptyList()) }
    var opened by remember { mutableStateOf<BackupPayload?>(null) }
    var err by remember { mutableStateOf("") }
    LaunchedEffect(c?.ns, c?.lastBackup) { if (c != null) list = runCatching { app.syncApi!!.backupList(c.ns) }.getOrDefault(emptyList()) }
    val ctx = androidx.compose.ui.platform.LocalContext.current
    // Backups to and from a file you pick (a folder, a USB drive, a cloud app): no server needed.
    val saveFile = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { uri ->
        if (uri != null) scope.launch {
            runCatching {
                val bytes = backups.createFile()
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { ctx.contentResolver.openOutputStream(uri)!!.use { it.write(bytes) } }
            }.onSuccess { app.showToast("Backup saved") }.onFailure { app.showToast("Couldn't save the backup") }
        }
    }
    val openFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && c != null) scope.launch {
            err = ""
            try {
                val bytes = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { ctx.contentResolver.openInputStream(uri)!!.use { it.readBytes() } }
                opened = backups.open(bytes, c.password).first
            } catch (e: VaultException.WrongPassword) {
                err = "Wrong backup password."
            } catch (e: VaultException.NeedsPassword) {
                err = "This backup is encrypted. Set the backup password it was made with above."
            } catch (e: Exception) {
                err = "That isn't a FluidMusic backup, or it's damaged."
            }
        }
    }
    if (c == null) {
        SetRow("Backups", "Keep copies of your likes, playlists and settings on your server, encrypted with a password.") {
            Btn("Set up backups", primary = true) { backups.setConf { it } }
        }
        return
    }
    SetRow(
        "Encryption",
        if (c.password != null) "On · XChaCha20-Poly1305 with a key from your backup password (Argon2id)." else "Off · backups can be read by anyone who has the file.",
    )
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(vertical = 8.dp)) {
        SecretField("password", pw, { pw = it }, if (c.password != null) "New backup password" else "Backup password")
        Btn("Save", primary = true, enabled = pw.codePointCount(0, pw.length) >= 8) {
            backups.setConf { it.copy(password = pw) }
            pw = ""
            app.showToast("Backups are encrypted again")
        }
    }
    SetRow("Schedule", "Runs while FluidMusic is open. If a backup was due while it was closed, it runs when you open it.") {
        Seg(listOf("Off", "Daily", "Weekly"), c.schedule) { v -> backups.setConf { it.copy(schedule = v) } }
    }
    SetRow("Keep", "Older backups on your server are deleted after a new one is made.") {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Btn("−") { backups.setConf { it.copy(keep = (it.keep - 1).coerceAtLeast(1)) } }
            T("  ${c.keep}  ", 16.sp, FontWeight.Bold)
            Btn("+") { backups.setConf { it.copy(keep = (it.keep + 1).coerceAtMost(100)) } }
        }
    }
    SetRow("Back up now", c.lastError?.let { "Last try failed: $it" } ?: if (c.lastBackup != null) "Last backup saved" else "Never backed up") {
        Btn("Back up", primary = true) {
            scope.launch {
                runCatching { backups.backupToServer() }.onSuccess { app.showToast("Backed up to ${app.health?.name ?: "your server"}") }
                    .onFailure { app.showToast("Backup failed") }
            }
        }
    }
    SetRow("Backup file", "Save a backup anywhere you like (a folder, a USB drive or a cloud app), and restore from one. No server needed.") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Btn("Save to a file") { saveFile.launch(backups.fileName()) }
            Btn("Restore from a file") { openFile.launch(arrayOf("*/*")) }
        }
    }
    Spacer(Modifier.height(10.dp))
    T("Recent backups", 15.sp, FontWeight.SemiBold)
    Muted("What's in a backup: your likes, playlists and settings, compressed with zstd. Decoy mode is never included.")
    opened?.let { p ->
        Column(Modifier.padding(vertical = 10.dp).border(1.dp, P.pal.accent.color(), RoundedCornerShape(10.dp)).padding(14.dp)) {
            T(backups.summary(p), 14.sp)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn("Restore", primary = true) { scope.launch { backups.restore(p); opened = null } }
                Btn("Cancel") { opened = null }
            }
        }
    }
    Err(err)
    if (list.isEmpty()) Muted("No backups yet.", modifier = Modifier.padding(top = 6.dp))
    list.forEach { b ->
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                T(b.name.removeSuffix(".fmbackup").replace('T', ' '), 14.sp)
                Muted("${b.size / 1024} KB", 12.sp)
            }
            Btn("Restore…") {
                scope.launch {
                    err = ""
                    try {
                        val bytes = app.syncApi!!.backupGet(c.ns, b.name)
                        opened = backups.open(bytes, c.password).first
                    } catch (e: VaultException.WrongPassword) {
                        err = "Wrong backup password."
                    } catch (e: VaultException.NeedsPassword) {
                        err = "This backup is encrypted. Set the backup password it was made with above."
                    } catch (e: Exception) {
                        err = "Couldn't open that backup."
                    }
                }
            }
        }
    }
}

/** The icon on the home screen. It belongs to the device, not to a profile. */
@Composable
private fun AppIconPicker(readOnly: Boolean) {
    T(stringResource(R.string.icon_title), 15.sp, FontWeight.SemiBold)
    if (LocalTv.current) {
        Muted(stringResource(R.string.icon_tv), modifier = Modifier.padding(top = 4.dp, bottom = 16.dp))
        return
    }
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var current by remember { mutableStateOf(AppIcons.current(ctx)) }
    Muted(stringResource(R.string.icon_sub), modifier = Modifier.padding(top = 4.dp))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 10.dp, bottom = 16.dp)) {
        AppIcon.entries.forEach { icon ->
            val shape = RoundedCornerShape(16.dp)
            Column(
                Modifier.width(92.dp)
                    .semantics { selected = current == icon }
                    .tappable(shape) {
                        if (!readOnly) {
                            AppIcons.choose(ctx, icon)
                            current = icon
                        }
                    }
                    .then(if (current == icon) Modifier.border(2.dp, P.pal.accent.color(), shape) else Modifier)
                    .padding(vertical = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Image(painterResource(icon.picture), null, Modifier.size(60.dp))
                Spacer(Modifier.height(6.dp))
                T(stringResource(icon.label), 13.sp, FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun AppearanceSection() {
    val app = LocalApp.current
    val s = app.settings
    val readOnly = app.active?.preview == true
    SetRow(
        "Mode",
        "Light and dark apply to every theme. The accent colour stays yours.",
        below = if (LocalTv.current) null else ({ Seg(listOf("Dark", "Light", "Match system"), s.appear) { v -> if (!readOnly) app.updateSettings { it.copy(appear = v) } } }),
    )
    if (LocalTv.current) Muted("TV stays dark, like Android TV itself.", modifier = Modifier.padding(vertical = 6.dp))
    Spacer(Modifier.height(10.dp))
    Spacer(Modifier.height(4.dp))
    T("Theme", 15.sp, FontWeight.SemiBold)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(vertical = 10.dp)) {
        THEMES.forEach { t ->
            val on = s.theme == t.id
            Box(
                Modifier.size(width = 130.dp, height = 80.dp).tappable { if (!readOnly) app.updateSettings { it.copy(theme = t.id, themeCustom = emptyMap()) } }
                    .background(t.c["bg"]!!.color()).then(if (on) Modifier.border(2.dp, P.pal.ink.color(), RoundedCornerShape(10.dp)) else Modifier),
            ) {
                Box(Modifier.size(width = 36.dp, height = 80.dp).background(t.c["side"]!!.color()))
                Box(Modifier.padding(start = 46.dp, top = 12.dp).size(18.dp).background(t.c["accent"]!!.color(), androidx.compose.foundation.shape.CircleShape))
                T(t.name, 13.sp, FontWeight.Bold, t.c["ink"]!!.color(), Modifier.align(Alignment.BottomStart).padding(start = 46.dp, bottom = 10.dp))
            }
        }
    }
    AppIconPicker(readOnly)
    T("Custom colours", 15.sp, FontWeight.SemiBold)
    Muted("Change any part of the theme with hue, saturation and lightness.")
    var open by remember { mutableStateOf<String?>(null) }
    val colors = themeColors(s.theme, s.themeCustom)
    THEME_PARTS.forEach { (part, label) ->
        Row(Modifier.fillMaxWidth().tappable { open = if (open == part) null else part }.padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(26.dp).background(colors[part]!!.color(), RoundedCornerShape(7.dp)))
            Spacer(Modifier.width(12.dp))
            T(label, 14.sp, FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Muted(colors[part]!!)
        }
        if (open == part) Box(Modifier.padding(start = 40.dp, bottom = 8.dp)) {
            HslEditor(colors[part]!!) { hex -> if (!readOnly) app.updateSettings { it.copy(themeCustom = it.themeCustom + (part to hex)) } }
        }
    }
    if (s.themeCustom.isNotEmpty()) Btn("Reset to ${THEMES.firstOrNull { it.id == s.theme }?.name ?: "theme"}") {
        app.updateSettings { it.copy(themeCustom = emptyMap()) }
    }
    Spacer(Modifier.height(16.dp))
    HorizontalDivider(color = P.pal.line.color())
    SetRow(
        stringResource(R.string.visual_title),
        stringResource(R.string.visual_sub),
        below = {
            Column {
                VisualChoices(VISUAL_CHOICES, s.visualSetting) { v ->
                    if (!readOnly) app.updateSettings { it.copy(visual = v, visualPicked = true) }
                }
                if (s.visualSetting != "Off") Box(Modifier.padding(top = 10.dp).size(width = 260.dp, height = 90.dp).background(P.pal.ctl.color(), RoundedCornerShape(10.dp))) {
                    Visualiser(s.visualSetting, Playback.current, true, visualColors(rememberCoverLook(Playback.current)), Modifier.matchParentSize())
                }
            }
        },
    )
    if (s.visualSetting != "Off") SetRow(
        stringResource(R.string.visual_react_title),
        stringResource(R.string.visual_react_sub),
        below = {
            VisualChoices(VISUAL_REACTS, s.visualReact, label = { it }) { v ->
                if (!readOnly) app.updateSettings { it.copy(visualReact = v) }
            }
        },
    )
    SetRow(stringResource(R.string.calm_title), stringResource(R.string.calm_sub), divider = false) {
        Toggle(s.calm, stringResource(R.string.calm_title)) { if (!readOnly) app.updateSettings { it.copy(calm = !it.calm) } }
    }
    val ratio = contrast(colors["ink"]!!, colors["bg"]!!)
    if (ratio < 4.5) T("Text and background are hard to tell apart (contrast ${"%.1f".format(ratio)}:1). Aim for at least 4.5:1.", 13.sp, color = Color(0xFFFFD60A))
}

@Composable
private fun PlaybackSection() {
    val app = LocalApp.current
    val s = app.settings
    val canT = app.health?.transcoding == true
    val dl = app.downloads.keys.size
    SetRow(
        "Streaming quality",
        if (canT) "Original plays the file as it is. Lower settings use less data." else "Your server has no ffmpeg, so music always streams in its original format.",
        below = {
            Seg(listOf("Original", "High", "Normal", "Data saver"), if (canT) s.streamQ else "Original") { v ->
                if (canT) app.updateSettings { it.copy(streamQ = v) }
            }
        },
    )
    if (dl > 0) SetRow("Downloads", "$dl songs kept on this device for listening offline.") {
        Btn("Remove all", danger = true) { app.downloads.removeAll() }
    }
    SetRow("When the songs run out: play similar songs", "Go on with songs by the same or similar artists: first from your playlists with the last song, then the rest of your library (and a few you don't have, when suggestions are on).") {
        Toggle(s.autoplay, "Play similar songs") { app.updateSettings { it.copy(autoplay = !it.autoplay) } }
    }
    SetRow("When the songs run out: download a new song", "Also download a song you don't have by the same or a similar artist in the background, and play it next. Needs the YouTube downloader, in Settings › Sources. Sends the artist's name to YouTube and Deezer through your server.") {
        Toggle(s.nextDownload, "Download a new song") { app.updateSettings { it.copy(nextDownload = !it.nextDownload) } }
    }
    SetRow("When the songs run out: start over", "When there's nothing else to play, go back to the first song. Off stops the music there; the Next button still goes to the first song.") {
        Toggle(s.nextLoop, "Start over") { app.updateSettings { it.copy(nextLoop = !it.nextLoop) } }
    }
    SetRow("Back starts the song over first", "When a song is more than 3 seconds in, Back starts it over, and pressing it again goes to the previous song. Off always goes to the previous song.") {
        Toggle(s.backRestarts, "Back starts the song over first") { app.updateSettings { it.copy(backRestarts = !it.backRestarts) } }
    }
    SetRow(stringResource(R.string.playback_gapless), stringResource(R.string.playback_gapless_sub)) {
        Toggle(s.gapless, stringResource(R.string.playback_gapless)) { app.updateSettings { it.copy(gapless = !it.gapless) } }
    }
    val off = stringResource(R.string.playback_crossfade_off)
    val labels = CROSSFADES.associateWith { if (it == 0) off else stringResource(R.string.playback_crossfade_secs, it) }
    SetRow(
        stringResource(R.string.playback_crossfade),
        stringResource(R.string.playback_crossfade_sub),
        below = { Seg(labels.values.toList(), labels[s.crossfade] ?: off) { v -> app.updateSettings { it.copy(crossfade = labels.entries.first { e -> e.value == v }.key) } } },
    )
    SetRow(stringResource(R.string.playback_normalize), stringResource(R.string.playback_normalize_sub)) {
        Toggle(s.normalize, stringResource(R.string.playback_normalize)) { app.updateSettings { it.copy(normalize = !it.normalize) } }
    }
    SetRow(
        stringResource(R.string.playback_podcast_speed),
        stringResource(R.string.playback_podcast_speed_sub),
        divider = false,
        below = { Seg(PODCAST_SPEEDS.map(::speedLabel), speedLabel(s.podcastSpeed)) { v -> app.updateSettings { it.copy(podcastSpeed = PODCAST_SPEEDS.first { x -> speedLabel(x) == v }) } } },
    )
}

@Composable
private fun ServerSection() {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    val h = app.health
    var url by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    SetRow(h?.name ?: "Server", listOfNotNull(app.conn?.takeIf { !it.linked }?.url, h?.let { "version ${it.version}" }).joinToString(" · ")) { Btn("Refresh") { app.refreshLibrary() } }
    SetRow("Transcoding", if (h?.transcoding == true) "ffmpeg is installed: lower streaming qualities are available." else "Not available: install ffmpeg on the server.")
    h?.onion_address?.let { SetRow("Onion address", it) }
    if (app.inDecoy) return
    ThisConnection()
    if (app.me?.role == "admin") {
        AwayFromHome()
        LinkedDevices()
        ServerAdmin()
    }
    Spacer(Modifier.height(10.dp))
    T("Backup servers", 15.sp, FontWeight.SemiBold)
    Muted("Other FluidMusic servers that mirror this one. When the main server can't be reached, FluidMusic uses the first one that answers." + (app.usingBackup?.let { " Now using ${it.name ?: it.url}." } ?: ""))
    app.backupServers.forEach { s ->
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            T("${s.name ?: s.url} · Backup", 14.sp, modifier = Modifier.weight(1f))
            Btn("Remove", danger = true) { app.removeBackupServer(s.url) }
        }
    }
    val tv = LocalTv.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 8.dp)) {
        if (tv) TvTextField(url, { url = it }, "Backup server address") else Field(url, { url = it }, "nas.home.lan:8920")
        if (tv) TvTextField(token, { token = it }, "Token from that server", password = true) else Field(token, { token = it.trim() }, "Token from that server", password = true)
        Btn("Add") {
            val u = normaliseUrl(url)
            if (u.isEmpty() || !validToken(token)) {
                err = "Enter the server's address and a token from it."
                return@Btn
            }
            scope.launch {
                err = try {
                    val c = ServerConn(u, token.trim())
                    val hh = Api(c).health()
                    Api(c).me()
                    app.addBackupServer(c.copy(name = hh.name))
                    url = ""
                    token = ""
                    ""
                } catch (e: ApiException) {
                    "Could not connect"
                }
            }
        }
        Err(err)
    }
    SetRow("Sign out", "Forget this server on this device. Your music stays on the server.") { Btn("Sign out", danger = true) { app.disconnect() } }
}

