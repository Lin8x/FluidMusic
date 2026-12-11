package org.fluidmusic.android.ui

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.FolderOff
import androidx.compose.material.icons.filled.LibraryMusic
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Storage
import androidx.compose.material3.Icon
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.FolderState
import org.fluidmusic.android.data.LibrariesInfo
import org.fluidmusic.android.data.LibraryFolder
import org.fluidmusic.android.data.folderName
import org.fluidmusic.android.data.folderState
import org.fluidmusic.android.data.friendlyPath
import org.fluidmusic.android.data.sourcesSummary

// Where the library's music comes from: the first-run folder step (with the
// permissions Android asks for), and the folder list shown on an empty
// library, at the foot of Home and in Settings.

private val OK = Color(0xFF30D158)
private val WARN = Color(0xFFFFD60A)
private val BAD = Color(0xFFFF6961)

/** The permission Android asks before FluidMusic can read songs and videos on the phone. */
fun musicPermissions(): Array<String> =
    if (Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.READ_MEDIA_AUDIO, Manifest.permission.READ_MEDIA_VIDEO)
    else arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)

fun hasMusicPermission(ctx: Context): Boolean =
    ctx.checkSelfPermission(musicPermissions()[0]) == PackageManager.PERMISSION_GRANTED

private fun hasNotificationPermission(ctx: Context): Boolean =
    Build.VERSION.SDK_INT < 33 || ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

private fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}

/** After "Don't allow" twice Android stops asking; then only the app's settings page can grant it. */
private fun canAskAgain(ctx: Context): Boolean =
    ctx.activity()?.shouldShowRequestPermissionRationale(musicPermissions()[0]) == true

private fun appSettings(ctx: Context) =
    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null))

/** Whether the "Your music" step is open: set by "Use music on this device", cleared by Continue. */
object FolderStep {
    var pending by mutableStateOf(false)
        private set
    private var loaded = false

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("fm-ui", Context.MODE_PRIVATE)

    /** Reads the saved state once; returns whether the step is open. */
    fun load(ctx: Context): Boolean {
        if (!loaded) {
            loaded = true
            pending = prefs(ctx).getBoolean("folder-step", false)
        }
        return pending
    }

    fun set(ctx: Context, v: Boolean) {
        loaded = true
        pending = v
        prefs(ctx).edit().putBoolean("folder-step", v).apply()
    }
}

@Composable
private fun IconTile(icon: ImageVector, tint: Color, size: Int = 36) {
    Box(
        Modifier.size(size.dp).background(tint.copy(alpha = .16f), RoundedCornerShape(10.dp)),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size((size * .55f).dp)) }
}

/** A permission, what it's for, and its state or a button to allow it. */
@Composable
private fun PermissionRow(icon: ImageVector, title: String, body: String, allowed: Boolean, button: String, onAllow: () -> Unit) {
    val pal = P.pal
    Row(
        Modifier.fillMaxWidth().background(pal.card.color(), RoundedCornerShape(14.dp))
            .border(1.dp, if (allowed) OK.copy(alpha = .35f) else pal.accent.color().copy(alpha = .35f), RoundedCornerShape(14.dp))
            .padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        IconTile(if (allowed) Icons.Filled.CheckCircle else icon, if (allowed) OK else pal.accentInk.color())
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            T(title, 15.sp, FontWeight.Bold)
            Muted(body, 13.sp)
            if (allowed) T("Allowed", 13.sp, FontWeight.SemiBold, OK)
            else Btn(button, primary = true, modifier = Modifier.padding(top = 6.dp), onClick = onAllow)
        }
    }
}

/**
 * First run, after "Use music on this device": ask for the media permission
 * (explaining why), start the library, then show which folders it reads with
 * what's in each, and let people add more before the library opens.
 */
@Composable
fun FolderSetup() {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var allowed by remember { mutableStateOf(hasMusicPermission(ctx)) }
    var notify by remember { mutableStateOf(hasNotificationPermission(ctx)) }
    var denied by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }

    val start: () -> Unit = {
        if (app.conn == null && !busy) {
            busy = true
            scope.launch {
                try {
                    app.useThisDevice()
                } catch (e: Exception) {
                    err = e.message ?: "Couldn't start the library on this device."
                } finally {
                    busy = false
                }
            }
        }
    }
    val askMusic = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        allowed = hasMusicPermission(ctx)
        denied = !allowed
        if (allowed) start()
    }
    val fromSettings = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        allowed = hasMusicPermission(ctx)
        if (allowed) {
            denied = false
            start()
        }
    }
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { notify = hasNotificationPermission(ctx) }
    // Already allowed (for example after reinstalling): go straight to the folders.
    LaunchedEffect(Unit) { if (allowed) start() }

    SetupBackdrop {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf("Welcome" to OK, "Your music" to P.pal.accentInk.color(), "Listen" to P.pal.muted.color()).forEach { (s, c) ->
                T(s.uppercase(), 11.sp, FontWeight.Bold, c, modifier = Modifier.border(1.dp, c.copy(alpha = .5f), RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp))
            }
        }
        T("Where's your music?", 26.sp, FontWeight.ExtraBold, align = TextAlign.Center)
        Muted(
            "FluidMusic plays the music stored on this device. It reads your files where they are and never uploads, moves or changes them.",
            14.sp, align = TextAlign.Center,
        )
        PermissionRow(
            Icons.Filled.LibraryMusic,
            "Music and videos on this device",
            if (denied) "FluidMusic can't find any songs without this. " + (if (canAskAgain(ctx)) "Tap Allow access and choose Allow." else "Open settings, tap Permissions › Music and audio, and choose Allow.")
            else "Android asks once. FluidMusic needs it to find songs in your Music and Download folders. Nothing leaves this device.",
            allowed,
            if (denied && !canAskAgain(ctx)) "Open settings" else "Allow access",
        ) {
            if (denied && !canAskAgain(ctx)) fromSettings.launch(appSettings(ctx)) else askMusic.launch(musicPermissions())
        }
        if (Build.VERSION.SDK_INT >= 33) {
            PermissionRow(
                Icons.Filled.Notifications,
                "Playback controls (optional)",
                "Shows what's playing with play and pause on the lock screen and in notifications.",
                notify,
                "Allow notifications",
            ) { askNotify.launch(Manifest.permission.POST_NOTIFICATIONS) }
        }
        if (err.isNotEmpty()) T(err, 13.sp, color = BAD)
        if (app.conn != null) {
            T("FOLDERS FLUIDMUSIC READS", 12.sp, FontWeight.Bold, P.pal.muted.color(), modifier = Modifier.fillMaxWidth())
            MusicSources("setup")
            Btn("Continue", primary = true, modifier = Modifier.fillMaxWidth()) { FolderStep.set(ctx, false) }
        } else {
            if (busy) Muted("Starting your library…")
            Btn("Back", modifier = Modifier.fillMaxWidth()) { FolderStep.set(ctx, false) }
        }
        Muted("You can add or remove folders any time in Settings, or from Home.", 12.sp, align = TextAlign.Center)
    }
}

/**
 * The folders the library reads, with what's in each and a way to add one.
 * [variant]: "setup", "empty" (an empty library), "compact" (the foot of Home) or "settings".
 */
@Composable
fun MusicSources(variant: String) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val pal = P.pal
    val local = app.conn?.local == true
    val manages = local || app.me?.role == "admin"
    if (!manages) {
        if (variant == "setup") return
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            IconTile(Icons.Filled.Storage, pal.accentInk.color())
            Column(Modifier.weight(1f)) {
                T("Music comes from ${app.health?.name ?: "your server"}", 15.sp, FontWeight.SemiBold)
                Muted("The server's owner chooses which folders it reads. Ask them to add music, or sign in with an admin token.", 12.sp)
            }
        }
        return
    }
    var libs by remember { mutableStateOf<LibrariesInfo?>(null) }
    var rev by remember { mutableIntStateOf(0) }
    var browsing by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    var allowed by remember { mutableStateOf(!local || hasMusicPermission(ctx)) }
    val askMusic = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        allowed = hasMusicPermission(ctx)
        if (allowed) scope.launch {
            try { app.api?.scan() } catch (_: Exception) { /* the list below shows what it can read */ }
            rev++
        } else if (!canAskAgain(ctx)) ctx.startActivity(appSettings(ctx))
    }
    // Load, and keep loading while the library reads its folders; then refresh the library once.
    LaunchedEffect(app.conn?.url, rev) {
        var waited = false
        repeat(80) {
            val l = runCatching { app.api?.libraries() }.getOrNull() ?: return@LaunchedEffect
            libs = l
            if (!l.scanning) {
                if (waited) app.refreshLibrary()
                return@LaunchedEffect
            }
            waited = true
            delay(1500)
        }
    }

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (local && !allowed) {
            PermissionRow(
                Icons.Filled.LibraryMusic,
                "FluidMusic can't see your music",
                "Android hasn't allowed FluidMusic to read music on this device, so every folder looks empty.",
                false,
                "Allow access",
            ) { askMusic.launch(musicPermissions()) }
        }
        val l = libs
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Muted(if (l == null) "Looking at your folders…" else sourcesSummary(l.libraries, l.scanning), 13.sp, Modifier.weight(1f))
            if (variant == "compact") T("Manage", 13.sp, FontWeight.SemiBold, pal.accentInk.color(), modifier = Modifier.tappable { Nav.go(Route.Settings("music")) }.padding(6.dp))
        }
        if (l != null && l.libraries.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().background(pal.card.color(), RoundedCornerShape(14.dp))) {
                l.libraries.forEachIndexed { i, f ->
                    if (i > 0) Box(Modifier.fillMaxWidth().padding(horizontal = 14.dp).height(1.dp).background(pal.ctl.color()))
                    FolderRow(f, l.scanning, local, removable = variant != "compact" && !f.from_config) {
                        scope.launch {
                            err = runCatching { app.api!!.removeLibrary(f.path) }.exceptionOrNull()?.message ?: ""
                            app.refreshLibrary()
                            rev++
                        }
                    }
                }
            }
        }
        if (err.isNotEmpty()) T(err, 13.sp, color = BAD)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Btn("Add folder", primary = variant != "compact" && l?.libraries.isNullOrEmpty()) { browsing = true }
            if (variant != "compact" && !l?.libraries.isNullOrEmpty()) Btn(if (l?.scanning == true) "Reading…" else "Rescan", enabled = l?.scanning != true) {
                scope.launch {
                    runCatching { app.api!!.scan() }.onFailure { err = it.message ?: "" }
                    rev++
                }
            }
        }
    }
    if (browsing) FolderBrowser({ browsing = false }) { path ->
        browsing = false
        scope.launch {
            err = try {
                app.api!!.addLibrary(path)
                app.showToast("Added ${folderName(path)}. Reading it now…")
                ""
            } catch (e: Exception) {
                e.message ?: ""
            }
            delay(400)
            rev++
        }
    }
}

@Composable
private fun FolderRow(f: LibraryFolder, scanning: Boolean, local: Boolean, removable: Boolean, onRemove: () -> Unit) {
    val pal = P.pal
    val st = folderState(f, scanning)
    val (label, tint) = when (st) {
        FolderState.Songs -> "${f.songs} ${if (f.songs == 1) "song" else "songs"}" to OK
        FolderState.Scanning -> "Reading…" to pal.muted.color()
        FolderState.Empty -> "Empty" to WARN
        FolderState.Missing -> "Not found" to BAD
        FolderState.Blocked -> "No access" to BAD
    }
    val hint = when (st) {
        FolderState.Empty -> "No music found yet. Copy songs (MP3, FLAC, M4A, OGG, Opus) into this folder, or into folders inside it."
        FolderState.Missing -> "It may be on an SD card or USB drive that isn't connected. Connect it, or remove the folder."
        FolderState.Blocked -> if (local) "Allow FluidMusic to read music and audio in Android's settings." else "The server isn't allowed to open this folder."
        else -> null
    }
    Row(Modifier.fillMaxWidth().padding(14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        IconTile(if (st == FolderState.Missing || st == FolderState.Blocked) Icons.Filled.FolderOff else Icons.Filled.Folder, if (st == FolderState.Songs || st == FolderState.Scanning) pal.accentInk.color() else tint)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            T(folderName(f.path), 15.sp, FontWeight.SemiBold, maxLines = 1)
            Muted(friendlyPath(f.path), 12.sp, maxLines = 2)
            if (hint != null) Muted(hint, 12.sp)
        }
        Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            T(label, 12.sp, FontWeight.SemiBold, tint)
            if (removable) T("Remove", 12.sp, FontWeight.SemiBold, pal.muted.color(), modifier = Modifier.tappable(onClick = onRemove).padding(4.dp))
        }
    }
}
