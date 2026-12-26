package org.fluidmusic.android.ui

import android.app.Activity
import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.ArtistDetail
import org.fluidmusic.android.data.DeletedSong
import org.fluidmusic.android.data.DeletedSongs
import org.fluidmusic.android.data.HiddenFile
import org.fluidmusic.android.data.NotDeleted
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.playback.Playback

/**
 * A song, a file hidden from the library, or an artist and all their songs, that someone wants to delete,
 * or songs in Recently deleted that should go for good.
 */
class DeleteAsk private constructor(
    val title: String,
    val artist: String?,
    val tracks: List<Track>,
    private val hiddenPath: String?,
    /** Set when it's an artist and everything by them. */
    val all: ArtistDetail? = null,
    /** Set when they're in Recently deleted already, and their files go for good. */
    val forGood: List<DeletedSong> = emptyList(),
) {
    constructor(t: Track) : this(t.displayTitle, t.artist, listOf(t), null)
    constructor(f: HiddenFile) : this(f.title ?: f.name, f.artist, emptyList(), f.path)
    constructor(list: List<DeletedSong>, title: String) : this(title, null, emptyList(), null, null, list)
    constructor(d: ArtistDetail) : this(d.artist.name, d.artist.name, d.tracks, null, d)

    /**
     * Deletes it. Says what puts it back, and which songs couldn't be deleted when there are many; a single
     * one throws. [trashed] says Android has moved the files to its bin.
     */
    suspend fun delete(app: AppState, block: Boolean, trashed: Boolean): DeletedSongs {
        val api = app.api ?: throw ApiException(0, "Can't reach the server")
        return when {
            forGood.isNotEmpty() -> {
                api.removeDeleted(forGood.map { it.id }).failed.firstOrNull()?.let { throw ApiException(0, it.error) }
                DeletedSongs()
            }
            all != null -> api.deleteSongs(tracks.map { it.id }, block, title, trashed)
            hiddenPath != null -> DeletedSongs(undo = api.deleteHidden(hiddenPath, block, trashed))
            else -> DeletedSongs(undo = api.deleteSong(tracks.first().id, block, trashed))
        }
    }

    /**
     * Where the files that [e] says FluidMusic isn't allowed to delete are on
     * this device (only asked when the library runs here).
     */
    suspend fun refusedPaths(app: AppState, e: Exception): List<String> = when {
        e is PartlyDeleted -> e.left.filter { it.status == 403 }.mapNotNull { n -> runCatching { app.api?.songFile(n.id) }.getOrNull() }
        e is ApiException && e.status == 403 -> listOfNotNull(hiddenPath ?: runCatching { app.api?.songFile(tracks.first().id) }.getOrNull())
        else -> emptyList()
    }

    companion object {
        /** What the dialog is asking about; null when it's closed. */
        var open by mutableStateOf<DeleteAsk?>(null)

        /** Asks before deleting an artist, with their songs as the library has them now. */
        fun artist(app: AppState, id: Long) {
            app.scope.launch {
                try {
                    val d = app.api?.artist(id) ?: throw ApiException(0, "Can't reach the server")
                    if (d.tracks.isEmpty()) app.showToast("${d.artist.name} has no songs to delete") else open = DeleteAsk(d)
                } catch (e: Exception) {
                    app.showToast(e.message ?: "Couldn't load that artist")
                }
            }
        }
    }
}

/** Some of an artist's songs were deleted, and [left] weren't. */
class PartlyDeleted(val left: List<NotDeleted>, total: Int) :
    Exception("Deleted ${total - left.size} of ${songs(total)}. The rest couldn't be deleted: ${left.first().error}")

private fun songs(n: Int) = if (n == 1) "1 song" else "$n songs"

/** What to say when a delete didn't work. */
fun deleteError(e: Throwable): String = when {
    e is ApiException && e.status == 405 -> "Your server is too old to delete songs. Update it first."
    else -> e.message ?: "Couldn't delete it"
}

/**
 * Android's name for a music file, to ask it to move one to its bin that belongs to
 * another app or was copied here by hand. Those can't be moved directly.
 */
private suspend fun mediaUri(ctx: Context, path: String): Uri? = withContext(Dispatchers.IO) {
    val all = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
    @Suppress("DEPRECATION")
    val data = MediaStore.Audio.Media.DATA
    runCatching {
        ctx.contentResolver.query(all, arrayOf(MediaStore.Audio.Media._ID), "$data = ?", arrayOf(path), null)?.use { c ->
            if (c.moveToFirst()) ContentUris.withAppendedId(all, c.getLong(0)) else null
        }
    }.getOrNull()
}

/**
 * The files Android has in its bin for us, by where they were. Only it can put them back, and only by the
 * name it had for them.
 */
private object SystemBin {
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("system-bin", Context.MODE_PRIVATE)

    fun remember(ctx: Context, files: Map<String, Uri>) =
        prefs(ctx).edit().apply { files.forEach { (path, uri) -> putString(path, uri.toString()) } }.apply()

    fun find(ctx: Context, path: String): Uri? = prefs(ctx).getString(path, null)?.let(Uri::parse)

    fun forget(ctx: Context, paths: List<String>) = prefs(ctx).edit().apply { paths.forEach { remove(it) } }.apply()
}

/** Deleted songs that someone wants back. */
class RestoreAsk(val ids: List<String>, val what: String) {
    companion object {
        /** What's being put back; null when nothing is. */
        var open by mutableStateOf<RestoreAsk?>(null)

        /** Goes up when something was deleted, hidden or put back, so the lists of those look again. */
        var changes by mutableIntStateOf(0)
    }
}

/** Puts deleted songs back, asking Android first for the files it keeps. */
@Composable
fun RestoreHost() {
    val app = LocalApp.current
    val ctx = LocalContext.current
    var waiting by remember { mutableStateOf<Pair<RestoreAsk, List<String>>?>(null) }

    suspend fun restore(ask: RestoreAsk) {
        val many = ask.ids.size > 1
        val said = try {
            val r = app.api?.restoreDeleted(ask.ids) ?: throw ApiException(0, "Can't reach the server")
            when {
                r.failed.isEmpty() -> "${ask.what} ${if (many) "are" else "is"} back in your music"
                r.restored.isEmpty() -> "Couldn't put ${if (many) "them" else "it"} back: ${r.failed.first().error}"
                else -> "${r.restored.size} of ${songs(ask.ids.size)} are back. The rest couldn't be put back: ${r.failed.first().error}"
            }
        } catch (e: Exception) {
            e.message ?: "Couldn't put it back"
        }
        app.refreshLibrary()
        RestoreAsk.changes++
        app.showToast(said)
    }

    val system = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        val (ask, paths) = waiting ?: return@rememberLauncherForActivityResult
        waiting = null
        if (r.resultCode != Activity.RESULT_OK) return@rememberLauncherForActivityResult
        app.scope.launch {
            restore(ask)
            SystemBin.forget(ctx, paths)
        }
    }
    val ask = RestoreAsk.open ?: return
    LaunchedEffect(ask) {
        RestoreAsk.open = null
        app.scope.launch {
            val files = if (app.conn?.local == true && Build.VERSION.SDK_INT >= 30) {
                runCatching { app.api?.deleted() }.getOrNull().orEmpty()
                    .filter { it.id in ask.ids }.mapNotNull { it.system_path }
                    .mapNotNull { p -> SystemBin.find(ctx, p)?.let { p to it } }
            } else emptyList()
            if (files.isNotEmpty() && Build.VERSION.SDK_INT >= 30) {
                try {
                    val sender = MediaStore.createTrashRequest(ctx.contentResolver, files.map { it.second }, false).intentSender
                    waiting = ask to files.map { it.first }
                    system.launch(IntentSenderRequest.Builder(sender).build())
                    return@launch
                } catch (_: Exception) {
                    // Gone from Android's bin: the library says so.
                    waiting = null
                }
            }
            restore(ask)
        }
    }
}

/** The song "Hide this song?" is asking about. */
object HideAsk {
    var open by mutableStateOf<Track?>(null)
}

/** "Hide this song?" */
@Composable
fun HideHost() {
    val t = HideAsk.open ?: return
    val app = LocalApp.current
    val who = if (app.conn?.local == true) "It leaves your library." else "It leaves the library for everyone who uses it."
    Confirm(
        "Hide “${t.displayTitle}”?",
        "$who The file isn't deleted, and you can put the song back at any time in Your Library › Hidden.",
        "Hide song",
        { HideAsk.open = null },
    ) {
        HideAsk.open = null
        app.scope.launch {
            try {
                val f = app.api?.hide(t.id) ?: throw ApiException(0, "Can't reach the server")
                if (Nav.current == Route.SongInfo(t.id)) Nav.back()
                app.refreshLibrary()
                RestoreAsk.changes++
                app.showToast("${t.displayTitle} is hidden. It's in Your Library › Hidden.") { app.scope.launch { putBack(app, f) } }
            } catch (e: Exception) {
                app.showToast(e.message ?: "Couldn't hide it")
            }
        }
    }
}

/** Lets a hidden file back into the library. */
suspend fun putBack(app: AppState, f: HiddenFile) {
    val err = runCatching { app.api!!.unhide(f.path) }.exceptionOrNull()
    app.refreshLibrary()
    RestoreAsk.changes++
    app.showToast(if (err == null) "${f.title ?: f.name} is back in your music" else err.message ?: "Couldn't put it back")
}

/** The playlist "Delete this playlist?" is asking about. */
object DeletePlaylistAsk {
    var open by mutableStateOf<Playlist?>(null)
}

@Composable
fun DeletePlaylistHost() {
    val p = DeletePlaylistAsk.open ?: return
    val app = LocalApp.current
    Confirm("Delete ${p.name}?", "The songs stay in your library.", "Delete playlist", { DeletePlaylistAsk.open = null }, danger = true) {
        DeletePlaylistAsk.open = null
        val undo = app.deletePlaylist(p.id)
        Nav.back()
        app.showToast("Deleted ${p.name}", undo)
    }
}

@Composable
private fun Confirm(title: String, text: String, yes: String, onClose: () -> Unit, danger: Boolean = false, onYes: () -> Unit) = AlertDialog(
    onDismissRequest = onClose,
    title = { Text(title) },
    text = { Muted(text, 14.sp) },
    confirmButton = { TextButton(onClick = onYes) { Text(yes, color = if (danger) Color(0xFFFF6961) else Color.Unspecified) } },
    dismissButton = { TextButton(onClick = onClose) { Text("Cancel") } },
)

/** "Delete this song?" Asked before every delete. */
@Composable
fun DeleteHost() {
    val ask = DeleteAsk.open ?: return
    val app = LocalApp.current
    val ctx = LocalContext.current
    var block by remember(ask) { mutableStateOf(app.settings.blockDeleted) }
    var busy by remember(ask) { mutableStateOf(false) }
    var err by remember(ask) { mutableStateOf("") }
    val good = ask.forGood.isNotEmpty()
    val count = if (good) ask.forGood.size else ask.tracks.size
    val many = count > 1
    // What puts them back. Kept over a second try, once Android let go of the files we may not move.
    val undo = remember(ask) { mutableListOf<String>() }
    var binned by remember(ask) { mutableStateOf<Map<String, Uri>>(emptyMap()) }
    // Whether the server keeps deleted songs for a while; null until it has said. Older ones don't.
    var keeps by remember(ask) { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(ask) {
        keeps = try {
            app.api?.deleted()?.let { true }
        } catch (e: Exception) {
            if (e is ApiException && (e.status == 404 || e.status == 405)) false else null
        }
    }

    suspend fun finish(trashed: Boolean = false) {
        val r = ask.delete(app, block, trashed)
        undo += r.undo
        RestoreAsk.changes++
        val left = r.failed
        if (good) {
            DeleteAsk.open = null
            return app.showToast("Deleted ${ask.title} for good")
        }
        val kept = left.map { it.id }.toSet()
        val gone = ask.tracks.filter { it.id !in kept }
        if (gone.isNotEmpty()) {
            Playback.drop(gone.map { it.id }.toSet())
            // The copies kept on this device for offline go too.
            app.downloadServer?.let { app.downloads.remove(it, gone) }
            if (gone.any { Nav.current == Route.SongInfo(it.id) }) Nav.back()
        }
        if (left.isNotEmpty()) {
            app.refreshLibrary()
            throw PartlyDeleted(left, ask.tracks.size)
        }
        // The artist's page has nothing left to show.
        val page = ask.all?.takeIf { it.songsByOthers == 0 }?.let { Route.Artist(it.artist.id) }
        if (page != null && Nav.current == page && !Nav.back()) Nav.tab(Route.Home)
        DeleteAsk.open = null
        app.refreshLibrary()
        val what = if (ask.all != null) "${songs(ask.tracks.size)} by ${ask.title}" else ask.title
        val back = if (many) "They won't come back unless you allow them" else "It won't come back unless you allow it"
        val keys = undo.toList()
        app.showToast(
            if (block) "Deleted $what. $back in Your Library › Hidden." else "Deleted $what",
            if (keys.isEmpty()) null else ({ RestoreAsk.open = RestoreAsk(keys, what) }),
        )
    }

    val system = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        if (r.resultCode != Activity.RESULT_OK) {
            busy = false
            return@rememberLauncherForActivityResult
        }
        // Android moved the files to its bin; now the library lets go of the songs.
        SystemBin.remember(ctx, binned)
        err = ""
        app.scope.launch {
            runCatching { finish(trashed = true) }.onFailure { err = deleteError(it) }
            busy = false
        }
    }
    val go: () -> Unit = {
        busy = true
        err = ""
        app.scope.launch {
            var asking = false
            try {
                finish()
            } catch (e: Exception) {
                val files = if (app.conn?.local == true && Build.VERSION.SDK_INT >= 30) {
                    ask.refusedPaths(app, e).mapNotNull { p -> mediaUri(ctx, p)?.let { p to it } }.toMap()
                } else emptyMap()
                if (files.isNotEmpty() && Build.VERSION.SDK_INT >= 30) {
                    // What to say when Android is told no after some songs went.
                    if (e is PartlyDeleted) err = deleteError(e)
                    binned = files
                    val sender = MediaStore.createTrashRequest(ctx.contentResolver, files.values.toList(), true).intentSender
                    system.launch(IntentSenderRequest.Builder(sender).build())
                    asking = true
                } else {
                    err = deleteError(e)
                }
            }
            if (!asking) busy = false
        }
    }
    AlertDialog(
        onDismissRequest = { if (!busy) DeleteAsk.open = null },
        title = {
            Text(
                when {
                    good -> "Delete ${if (many) ask.title else "“${ask.title}”"} for good?"
                    ask.all == null -> "Delete “${ask.title}”?"
                    many -> "Delete ${ask.title} and all ${ask.tracks.size} songs?"
                    else -> "Delete ${ask.title} and their 1 song?"
                },
            )
        },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val by = ask.artist?.let { " by $it" } ?: ""
                val who = if (app.conn?.local == true) "" else ", for everyone who uses this library"
                val files = if (many) "The files of these songs are" else "The song's file$by is"
                val undoing = when (keeps) {
                    null -> ""
                    true -> " You can put ${if (many) "them" else "it"} back for 30 days in Your Library › Hidden."
                    false -> " This can't be undone."
                }
                Muted(
                    if (good) "The ${if (many) "files are" else "file is"} removed for good. This can't be undone." else "$files deleted from your music folder$who.$undoing",
                    14.sp,
                )
                ask.all?.let { d ->
                    if (d.shared.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        T("${songs(d.shared.size)} with other artists will be gone from their pages too:", 14.sp, FontWeight.SemiBold)
                        d.shared.forEach { t ->
                            val others = t.artistNames.filter { it != d.artist.name }
                            Muted(t.displayTitle + if (others.isEmpty()) "" else " with ${others.joinToString()}", 13.sp)
                        }
                    }
                    if (d.songsByOthers > 0) {
                        val stay = if (d.songsByOthers == 1) "stays" else "stay"
                        Muted("${songs(d.songsByOthers)} by others on ${ask.title}'s albums $stay, so ${ask.title} stays in your library too.", 14.sp)
                    }
                }
                if (!good) Row(
                    Modifier.fillMaxWidth().tappable { if (!busy) block = !block },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(block, null)
                    Column(Modifier.weight(1f)) {
                        val them = if (many) "them" else "it"
                        val these = if (many) "these songs. Other songs by ${ask.title} can still be added" else "this song"
                        T("Keep $them from coming back", 14.sp, FontWeight.SemiBold)
                        Muted("Downloads, added files and synced folders skip $these. You can allow $them again in Your Library › Hidden.", 12.sp)
                    }
                }
                if (err.isNotEmpty()) T(err, 13.sp, color = Color(0xFFFF6961))
            }
        },
        confirmButton = {
            TextButton(onClick = go, enabled = !busy) { Text(if (busy) "Deleting…" else if (good) "Delete for good" else if (many) "Delete $count songs" else "Delete song", color = Color(0xFFFF6961)) }
        },
        dismissButton = { TextButton(onClick = { DeleteAsk.open = null }, enabled = !busy) { Text("Cancel") } },
    )
}
