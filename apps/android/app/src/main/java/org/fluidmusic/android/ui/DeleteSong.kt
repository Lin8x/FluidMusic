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
import androidx.compose.runtime.getValue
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
import org.fluidmusic.android.data.HiddenFile
import org.fluidmusic.android.data.NotDeleted
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.playback.Playback

/** A song, a file hidden from the library, or an artist and all their songs, that someone wants to delete for good. */
class DeleteAsk private constructor(
    val title: String,
    val artist: String?,
    val tracks: List<Track>,
    private val hiddenPath: String?,
    /** Set when it's an artist and everything by them. */
    val all: ArtistDetail? = null,
) {
    constructor(t: Track) : this(t.displayTitle, t.artist, listOf(t), null)
    constructor(f: HiddenFile) : this(f.title ?: f.name, f.artist, emptyList(), f.path)
    constructor(d: ArtistDetail) : this(d.artist.name, d.artist.name, d.tracks, null, d)

    /** Deletes it. Returns the songs that couldn't be deleted when there are many; a single one throws. */
    suspend fun delete(app: AppState, block: Boolean): List<NotDeleted> {
        val api = app.api ?: throw ApiException(0, "Can't reach the server")
        when {
            all != null -> return api.deleteSongs(tracks.map { it.id }, block).failed
            hiddenPath != null -> api.deleteHidden(hiddenPath, block)
            else -> api.deleteSong(tracks.first().id, block)
        }
        return emptyList()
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
 * Android's name for a music file, to ask it to delete one that belongs to
 * another app or was copied here by hand. Those can't be deleted directly.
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

/** "Delete this song?" Asked before every delete, since the file can't be brought back. */
@Composable
fun DeleteHost() {
    val ask = DeleteAsk.open ?: return
    val app = LocalApp.current
    val ctx = LocalContext.current
    var block by remember(ask) { mutableStateOf(app.settings.blockDeleted) }
    var busy by remember(ask) { mutableStateOf(false) }
    var err by remember(ask) { mutableStateOf("") }
    val many = ask.tracks.size > 1

    suspend fun finish() {
        val left = ask.delete(app, block)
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
        app.showToast(if (block) "Deleted $what. $back in Your Library › Hidden." else "Deleted $what")
    }

    val system = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        if (r.resultCode != Activity.RESULT_OK) {
            busy = false
            return@rememberLauncherForActivityResult
        }
        // Android deleted the files; now the library lets go of the songs.
        err = ""
        app.scope.launch {
            runCatching { finish() }.onFailure { err = deleteError(it) }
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
                val uris = if (app.conn?.local == true && Build.VERSION.SDK_INT >= 30) {
                    ask.refusedPaths(app, e).mapNotNull { mediaUri(ctx, it) }
                } else emptyList()
                if (uris.isNotEmpty() && Build.VERSION.SDK_INT >= 30) {
                    // What to say when Android is told no after some songs went.
                    if (e is PartlyDeleted) err = deleteError(e)
                    val sender = MediaStore.createDeleteRequest(ctx.contentResolver, uris).intentSender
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
                Muted("$files deleted from your music folder$who. This can't be undone.", 14.sp)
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
                Row(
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
            TextButton(onClick = go, enabled = !busy) { Text(if (busy) "Deleting…" else if (many) "Delete ${ask.tracks.size} songs" else "Delete song", color = Color(0xFFFF6961)) }
        },
        dismissButton = { TextButton(onClick = { DeleteAsk.open = null }, enabled = !busy) { Text("Cancel") } },
    )
}
