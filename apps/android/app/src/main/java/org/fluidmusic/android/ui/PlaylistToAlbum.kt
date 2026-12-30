package org.fluidmusic.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.albumArtist
import org.fluidmusic.android.data.albumRequest

/** The playlist "Convert to album" is asking about. */
object PlaylistToAlbumAsk {
    var open by mutableStateOf<Playlist?>(null)
}

/** Makes the playlist an album, in place of the playlist, and opens it. */
private suspend fun convert(app: AppState, p: Playlist, list: List<Track>, title: String, artist: String) {
    val api = app.api ?: throw ApiException(0, "Can't reach the server")
    val r = try {
        api.playlistToAlbum(albumRequest(p, list, title, artist, app.serverKey))
    } catch (e: ApiException) {
        if (e.status == 404 || e.status == 405) throw ApiException(e.status, "Your server needs an update before it can turn playlists into albums.")
        throw e
    }
    val album = r.album ?: throw ApiException(0, "Couldn't make the album")
    PlaylistToAlbumAsk.open = null
    val putBack = app.deletePlaylist(p.id)
    app.refreshLibrary(quiet = true).join()
    if (Nav.current == Route.Playlist(p.id)) {
        Nav.back()
        album.album_id?.let { Nav.go(Route.Album(it)) }
    }
    app.showToast("“${album.title}” is now an album with ${songCount(r.count)}") {
        app.scope.launch {
            try {
                api.undoPlaylistAlbum(album.id)
                putBack()
                app.refreshLibrary(quiet = true).join()
                if (Nav.current == album.album_id?.let { Route.Album(it) }) Nav.back()
                Nav.go(Route.Playlist(p.id))
                app.showToast("${p.name} is a playlist again")
            } catch (e: Exception) {
                app.showToast(e.message ?: "Couldn't undo it")
            }
        }
    }
}

/** "Convert to album": the album's name and artist, and what changes. */
@Composable
fun PlaylistToAlbumHost() {
    val p = PlaylistToAlbumAsk.open ?: return
    val app = LocalApp.current
    // A song that's in the playlist twice is on the album once.
    val list = remember(p) { app.resolve(p.tracks).distinctBy { it.id } }
    var title by remember(p) { mutableStateOf(p.name) }
    var artist by remember(p) { mutableStateOf(albumArtist(list)) }
    var busy by remember(p) { mutableStateOf(false) }
    var err by remember(p) { mutableStateOf("") }
    val close = { if (!busy) PlaylistToAlbumAsk.open = null }
    AlertDialog(
        onDismissRequest = close,
        title = { Text("Convert to album") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                T("Album name", 13.sp, FontWeight.SemiBold)
                Name(title, { title = it.take(300) }, "Album name")
                T("Album artist", 13.sp, FontWeight.SemiBold)
                Name(artist, { artist = it.take(300) }, "Album artist")
                val who = if (app.conn?.local == true) "" else ", for everyone who uses this library"
                Muted(
                    "${songCount(list.size)} will move to this album, off the ${if (list.size == 1) "album it is" else "albums they are"} on now$who. " +
                        "The album takes the place of this playlist.",
                    14.sp,
                )
                if (p.online?.server == app.serverKey) Muted("Songs you add later from the same online playlist will go on this album too.", 14.sp)
                if (err.isNotEmpty()) T(err, 14.sp, color = Color(0xFFFF6961))
            }
        },
        confirmButton = {
            TextButton(
                enabled = !busy && title.isNotBlank() && artist.isNotBlank(),
                onClick = {
                    busy = true
                    err = ""
                    app.scope.launch {
                        try {
                            convert(app, p, list, title, artist)
                        } catch (e: Exception) {
                            err = e.message ?: "Couldn't make the album"
                        }
                        busy = false
                    }
                },
            ) { Text(if (busy) "Converting…" else "Convert to album") }
        },
        dismissButton = { TextButton(onClick = close, enabled = !busy) { Text("Cancel") } },
    )
}

@Composable
private fun Name(value: String, onChange: (String) -> Unit, label: String) =
    if (LocalTv.current) TvTextField(value, onChange, label) else Field(value, onChange, label)
