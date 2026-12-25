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
import org.fluidmusic.android.data.HiddenFile
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.playback.Playback

/** A song, or a file hidden from the library, that someone wants to delete for good. */
class DeleteAsk private constructor(val title: String, val artist: String?, val track: Track?, private val hiddenPath: String?) {
    constructor(t: Track) : this(t.displayTitle, t.artist, t, null)
    constructor(f: HiddenFile) : this(f.title ?: f.name, f.artist, null, f.path)

    suspend fun delete(app: AppState, block: Boolean) {
        val api = app.api ?: throw ApiException(0, "Can't reach the server")
        if (track != null) api.deleteSong(track.id, block) else api.deleteHidden(hiddenPath!!, block)
    }

    /** Where the file is on this device (only asked when the library runs here). */
    suspend fun path(app: AppState): String? = hiddenPath ?: track?.let { app.api?.songFile(it.id) }

    companion object {
        /** What the dialog is asking about; null when it's closed. */
        var open by mutableStateOf<DeleteAsk?>(null)
    }
}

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

    suspend fun finish() {
        ask.delete(app, block)
        ask.track?.let { t ->
            Playback.drop(t.id)
            // The copy kept on this device for offline goes too.
            app.downloadServer?.let { app.downloads.remove(it, listOf(t)) }
            if (Nav.current == Route.SongInfo(t.id)) Nav.back()
        }
        DeleteAsk.open = null
        app.refreshLibrary()
        app.showToast(
            if (block) "Deleted ${ask.title}. It won't come back unless you allow it in Your Library › Hidden." else "Deleted ${ask.title}",
        )
    }

    val system = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        if (r.resultCode != Activity.RESULT_OK) {
            busy = false
            return@rememberLauncherForActivityResult
        }
        // Android deleted the file; now the library lets go of the song.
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
                val uri = if (e is ApiException && e.status == 403 && app.conn?.local == true && Build.VERSION.SDK_INT >= 30) {
                    runCatching { ask.path(app) }.getOrNull()?.let { mediaUri(ctx, it) }
                } else null
                if (uri != null && Build.VERSION.SDK_INT >= 30) {
                    val sender = MediaStore.createDeleteRequest(ctx.contentResolver, listOf(uri)).intentSender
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
        title = { Text("Delete “${ask.title}”?") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val by = ask.artist?.let { " by $it" } ?: ""
                val who = if (app.conn?.local == true) "" else ", for everyone who uses this library"
                Muted("The song's file$by is deleted from your music folder$who. This can't be undone.", 14.sp)
                Row(
                    Modifier.fillMaxWidth().tappable { if (!busy) block = !block },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(block, null)
                    Column(Modifier.weight(1f)) {
                        T("Keep it from coming back", 14.sp, FontWeight.SemiBold)
                        Muted("Downloads, added files and synced folders skip this song. You can allow it again in Your Library › Hidden.", 12.sp)
                    }
                }
                if (err.isNotEmpty()) T(err, 13.sp, color = Color(0xFFFF6961))
            }
        },
        confirmButton = {
            TextButton(onClick = go, enabled = !busy) { Text(if (busy) "Deleting…" else "Delete song", color = Color(0xFFFF6961)) }
        },
        dismissButton = { TextButton(onClick = { DeleteAsk.open = null }, enabled = !busy) { Text("Cancel") } },
    )
}
