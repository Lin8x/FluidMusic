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
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.FolderOff
import androidx.compose.material.icons.filled.LibraryMusic
import androidx.compose.material.icons.filled.Movie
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okio.source
import org.fluidmusic.android.R
import org.fluidmusic.android.data.FolderState
import org.fluidmusic.android.data.LibrariesInfo
import org.fluidmusic.android.data.LibraryFolder
import org.fluidmusic.android.data.folderName
import org.fluidmusic.android.data.folderState
import org.fluidmusic.android.data.Station
import org.fluidmusic.android.data.friendlyPath
import org.fluidmusic.android.data.sourcesSummary

// Where the library's music comes from: what an empty Home says (and the
// permission Android asks for), and the folder list shown at the foot of Home,
// in Add music and in Settings.

private val OK = Color(0xFF30D158)
private val WARN = Color(0xFFFFD60A)
private val BAD = Color(0xFFFF6961)

/** The permission Android asks before FluidMusic can read songs and videos on the phone. */
fun musicPermissions(): Array<String> =
    if (Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.READ_MEDIA_AUDIO, Manifest.permission.READ_MEDIA_VIDEO)
    else arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)

/** Songs only: the one question asked at first start. Videos are asked for in Settings. */
fun songPermission(): String = musicPermissions()[0]

private fun hasVideoPermission(ctx: Context): Boolean =
    ctx.checkSelfPermission(musicPermissions().last()) == PackageManager.PERMISSION_GRANTED

fun hasMusicPermission(ctx: Context): Boolean =
    ctx.checkSelfPermission(musicPermissions()[0]) == PackageManager.PERMISSION_GRANTED

private fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}

/** After "Don't allow" twice Android stops asking; then only the app's settings page can grant it. */
private fun canAskAgain(ctx: Context, permission: String = songPermission()): Boolean =
    ctx.activity()?.shouldShowRequestPermissionRationale(permission) == true

private fun appSettings(ctx: Context) =
    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null))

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
 * An empty Home: says why there are no songs, with one main button that always
 * leads to music.
 */
@Composable
fun NoSongs() {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val r = radio()
    val local = app.conn?.local == true
    var allowed by remember { mutableStateOf(!local || hasMusicPermission(ctx)) }
    // Android stopped asking: only its settings page can allow it now.
    var viaSettings by remember { mutableStateOf(false) }
    var looking by remember { mutableStateOf(allowed) }
    var rev by remember { mutableIntStateOf(0) }
    var station by remember { mutableStateOf<Station?>(null) }
    val answered: () -> Unit = {
        allowed = hasMusicPermission(ctx)
        viaSettings = !allowed && !canAskAgain(ctx)
        if (allowed) scope.launch {
            looking = true
            runCatching { app.api?.scan() }
            rev++
        }
    }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { answered() }
    val settings = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { answered() }
    // Wait while the library reads its folders, then show what it found.
    LaunchedEffect(app.conn?.url, rev, allowed) {
        if (!allowed) return@LaunchedEffect
        repeat(200) {
            val l = runCatching { app.api?.libraries() }.getOrNull()
            if (l?.scanning != true) {
                if (l != null) app.refreshLibrary().join()
                looking = false
                return@LaunchedEffect
            }
            looking = true
            delay(1500)
        }
        looking = false
    }
    LaunchedEffect(r.allowed, app.synced) { if (r.allowed) station = runCatching { r.search(null, null).firstOrNull() }.getOrNull() }

    val (title, sub) = when {
        !allowed -> R.string.empty_blocked to if (viaSettings) R.string.empty_settingsSub else R.string.empty_blockedSub
        looking -> R.string.empty_looking to R.string.empty_lookingSub
        else -> (if (app.viewData.playlists.any { it.online != null }) R.string.empty_more else R.string.empty_none) to R.string.empty_noneSub
    }
    Column(
        Modifier.fillMaxWidth().background(P.pal.card.color(), RoundedCornerShape(20.dp)).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        T(stringResource(title), 22.sp, FontWeight.ExtraBold)
        Muted(stringResource(sub), 15.sp)
        if (allowed && looking) return@Column
        if (!allowed) {
            BigButton(stringResource(R.string.empty_find)) { if (viaSettings) settings.launch(appSettings(ctx)) else ask.launch(songPermission()) }
            QuietLink(stringResource(R.string.bring_go)) { openImport(ctx) }
        } else {
            BigButton(stringResource(R.string.bring_go)) { openImport(ctx) }
            QuietLink(stringResource(R.string.empty_add)) { Nav.go(Route.AddMusic) }
        }
        station?.let { s -> QuietLink(stringResource(R.string.empty_radio)) { scope.launch { r.play(s.uuid, s.name) } } }
    }
}

/**
 * The folders the library reads, with what's in each and a way to add one.
 * [variant]: "empty" (an empty library), "compact" (the foot of Home) or "settings".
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
    var adding by remember { mutableStateOf("") }
    var allowed by remember { mutableStateOf(!local || hasMusicPermission(ctx)) }
    // One song file or many, from the phone's own file picker: copied into a music folder.
    val pickSongs = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        scope.launch {
            err = ""
            var added = 0
            var already = 0
            val failed = mutableListOf<String>()
            uris.forEachIndexed { i, uri ->
                val name = displayName(ctx, uri) ?: "song"
                adding = "Adding $name (${i + 1} of ${uris.size})…"
                if (!isSongName(name)) {
                    failed += name
                    return@forEachIndexed
                }
                try {
                    if (app.api!!.addSong(uriBody(ctx, uri), name)) already++ else added++
                } catch (e: Exception) {
                    failed += name
                    err = "$name: ${e.message ?: "couldn't be added"}"
                }
            }
            adding = ""
            app.showToast(addedSummary(added, already, failed))
            app.refreshLibrary()
            rev++
        }
    }
    var videos by remember { mutableStateOf(!local || hasVideoPermission(ctx)) }
    val askVideos = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        videos = hasVideoPermission(ctx)
        if (videos) scope.launch {
            runCatching { app.api?.scan() }
            rev++
        } else if (!canAskAgain(ctx, musicPermissions().last())) ctx.startActivity(appSettings(ctx))
    }
    val askMusic = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        allowed = hasMusicPermission(ctx)
        if (allowed) scope.launch {
            try { app.api?.scan() } catch (_: Exception) { /* the list below shows what it can read */ }
            rev++
        } else if (!canAskAgain(ctx)) ctx.startActivity(appSettings(ctx))
    }
    // Load, and keep loading while the library reads its folders; then refresh the library once.
    LaunchedEffect(app.conn?.url, rev, app.synced) {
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

    // Folders people usually keep music in, offered when they exist and aren't read yet.
    val suggested = remember(libs) {
        val l = libs ?: return@remember emptyList<String>()
        if (!local) return@remember emptyList<String>()
        @Suppress("DEPRECATION")
        val base = android.os.Environment.getExternalStorageDirectory()
        listOf("Music", "Download", "Recordings")
            .map { java.io.File(base, it).path }
            .filter { p -> java.io.File(p).isDirectory && l.libraries.none { p.startsWith(it.path) || it.path.startsWith(p) } }
    }
    val addPath: (String) -> Unit = { path ->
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

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (local && !allowed) {
            PermissionRow(
                Icons.Filled.LibraryMusic,
                "FluidMusic can't see your music",
                "Android hasn't allowed FluidMusic to read music on this device, so every folder looks empty.",
                false,
                "Allow access",
            ) { askMusic.launch(arrayOf(songPermission())) }
        }
        val l = libs
        if (variant != "empty") {
            Muted(if (l == null) "Looking at your folders…" else sourcesSummary(l.libraries, l.scanning), 13.sp)
        }
        // One card: each folder on a line, then "Add a folder".
        Column(Modifier.fillMaxWidth().background(pal.card.color(), RoundedCornerShape(16.dp))) {
            l?.libraries?.forEachIndexed { i, f ->
                if (i > 0) Divider()
                FolderRow(f, l.scanning, local, removable = !f.from_config) {
                    scope.launch {
                        err = runCatching { app.api!!.removeLibrary(f.path) }.exceptionOrNull()?.message ?: ""
                        app.refreshLibrary()
                        rev++
                    }
                }
            }
            suggested.forEach { p ->
                if (l?.libraries?.isNotEmpty() == true || p != suggested.first()) Divider()
                LineButton(Icons.Filled.Add, "Add ${folderName(p)}", friendlyPath(p), dim = true) { addPath(p) }
            }
            if (l?.libraries?.isNotEmpty() == true || suggested.isNotEmpty()) Divider()
            LineButton(Icons.Filled.CreateNewFolder, "Choose another folder…", null) { browsing = true }
            Divider()
            LineButton(Icons.Filled.LibraryMusic, "Pick song files…", "One or many. They're copied into your music folder, filed by artist and album.") {
                if (adding.isEmpty()) pickSongs.launch(arrayOf("audio/*"))
            }
        }
        if (variant == "settings" && allowed && !videos) LineButton(Icons.Filled.Movie, "Find videos too", "Shows the music videos on this device.") { askVideos.launch(musicPermissions()) }
        if (adding.isNotEmpty()) Muted(adding, 12.sp)
        if (err.isNotEmpty()) T(err, 13.sp, color = BAD)
        if (!l?.libraries.isNullOrEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Muted(if (l?.scanning == true) "Reading your folders…" else "New songs show up on their own.", 12.sp, Modifier.weight(1f))
                T(
                    if (l?.scanning == true) "Reading…" else "Read again",
                    13.sp, FontWeight.SemiBold, if (l?.scanning == true) pal.muted.color() else pal.accentInk.color(),
                    modifier = Modifier.tappable {
                        if (l?.scanning != true) scope.launch {
                            runCatching { app.api!!.scan() }.onFailure { err = it.message ?: "" }
                            rev++
                        }
                    }.padding(8.dp),
                )
            }
        }
    }
    if (browsing) FolderBrowser({ browsing = false }) { path ->
        browsing = false
        addPath(path)
    }
}

@Composable
private fun Divider() {
    Box(Modifier.fillMaxWidth().padding(start = 60.dp).height(1.dp).background(P.pal.ctl.color()))
}

/** A row in the folder card that does something, like "Add Download". */
@Composable
private fun LineButton(icon: ImageVector, title: String, sub: String?, dim: Boolean = false, onClick: () -> Unit) {
    val pal = P.pal
    Row(
        Modifier.fillMaxWidth().tappable(RoundedCornerShape(16.dp), onClick).padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(32.dp), contentAlignment = Alignment.Center) {
            Icon(icon, null, tint = pal.accentInk.color().copy(alpha = if (dim) .75f else 1f), modifier = Modifier.size(22.dp))
        }
        Column(Modifier.weight(1f)) {
            T(title, 15.sp, FontWeight.SemiBold, pal.accentInk.color(), maxLines = 1)
            if (sub != null) Muted(sub, 12.sp, maxLines = 1)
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
        FolderState.Empty -> "No songs yet" to WARN
        FolderState.Missing -> "Not found" to BAD
        FolderState.Blocked -> "No access" to BAD
    }
    val hint = when (st) {
        FolderState.Empty -> "Copy songs (MP3, FLAC, M4A, OGG, Opus, WAV) here, or into folders inside it."
        FolderState.Missing -> "On an SD card or USB drive that isn't connected?"
        FolderState.Blocked -> if (local) "Allow FluidMusic to read music in Android's settings." else "The server isn't allowed to open it."
        else -> null
    }
    var confirm by remember(f.path) { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 6.dp, top = 12.dp, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(32.dp), contentAlignment = Alignment.Center) {
            Icon(
                if (st == FolderState.Missing || st == FolderState.Blocked) Icons.Filled.FolderOff else Icons.Filled.Folder, null,
                tint = if (st == FolderState.Songs || st == FolderState.Scanning) pal.accentInk.color() else tint, modifier = Modifier.size(24.dp),
            )
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            T(folderName(f.path), 15.sp, FontWeight.SemiBold, maxLines = 1)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(7.dp).background(tint, RoundedCornerShape(50)))
                Spacer(Modifier.width(6.dp))
                T(label, 12.sp, FontWeight.SemiBold, tint, maxLines = 1)
                Muted("  ·  " + friendlyPath(f.path), 12.sp, maxLines = 1)
            }
            if (hint != null) Muted(hint, 12.sp)
        }
        if (removable) {
            if (confirm) T("Remove", 13.sp, FontWeight.SemiBold, BAD, modifier = Modifier.tappable(onClick = onRemove).padding(8.dp))
            else Icon(
                Icons.Filled.Close, "Remove ${folderName(f.path)}", tint = pal.muted.color(),
                modifier = Modifier.size(36.dp).tappable(RoundedCornerShape(50)) { confirm = true }.padding(8.dp),
            )
        }
    }
}

/** One quiet line at the foot of Home: how many songs, and a way to the folders. */
@Composable
fun MusicFootnote() {
    val app = LocalApp.current
    val pal = P.pal
    val n = app.visibleTracks.size
    Row(
        Modifier.fillMaxWidth().padding(top = 28.dp).tappable { Nav.go(Route.Settings("music")) }.padding(vertical = 10.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(Icons.Filled.Folder, null, tint = pal.muted.color(), modifier = Modifier.size(18.dp))
        Muted("$n ${if (n == 1) "song" else "songs"} in your library · Music folders", 13.sp, Modifier.weight(1f), maxLines = 1)
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = pal.muted.color(), modifier = Modifier.size(18.dp))
    }
}

/** File types the library reads. */
fun isSongName(name: String) = Regex("""\.(flac|m4a|mp3|ogg|opus|wav)$""", RegexOption.IGNORE_CASE).containsMatchIn(name)

/** "Added 3 songs. 1 was already there. Couldn't add notes.pdf." */
fun addedSummary(added: Int, already: Int, failed: List<String>): String = listOfNotNull(
    if (added > 0) "Added $added ${if (added == 1) "song" else "songs"}." else null,
    if (already > 0) "$already ${if (already == 1) "was" else "were"} already there." else null,
    if (failed.isNotEmpty()) "Couldn't add ${failed.take(3).joinToString(", ")}${if (failed.size > 3) " and ${failed.size - 3} more" else ""}." else null,
).joinToString(" ").ifEmpty { "Nothing was added." }

/** A picked file's name, as the phone shows it. */
private fun displayName(ctx: android.content.Context, uri: android.net.Uri): String? =
    ctx.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) c.getString(0) else null
    }

/** Streams a picked file to the server without loading it all into memory. */
private fun uriBody(ctx: android.content.Context, uri: android.net.Uri): okhttp3.RequestBody = object : okhttp3.RequestBody() {
    override fun contentType() = "application/octet-stream".toMediaType()
    override fun writeTo(sink: okio.BufferedSink) {
        val input = ctx.contentResolver.openInputStream(uri) ?: throw java.io.IOException("Can't read the file")
        input.source().use { sink.writeAll(it) }
    }
}
