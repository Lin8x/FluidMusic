package org.fluidmusic.android.ui

import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Download
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.SaveIs
import org.fluidmusic.android.data.SaveState
import org.fluidmusic.android.data.SaveWay
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.freeSaveState
import org.fluidmusic.android.data.saveWay
import org.fluidmusic.android.data.siteSaveState
import org.fluidmusic.android.playback.Playback

// Save, for a song that isn't in your library yet: where the heart is on your
// own songs, in Now playing, in Song info and at the top of the song's menu.

/** What a Save button shows, and what pressing it does. [video] is there for YouTube songs. */
class Saving(val state: SaveState, val save: () -> Unit, val video: (() -> Unit)? = null)

/** How saving [t] stands, or null when there's nothing to offer. */
@Composable
fun rememberSaving(t: Track): Saving? {
    val app = LocalApp.current
    val way = saveWay(t) ?: return null
    val free = Playback.discovery ?: return null
    // Only whoever manages the library can add songs to it.
    if (!free.canSave) return null
    val have = app.owned.copyOf(t.external?.page, t.title, t.artist, t.duration_ms) != null
    return when (way) {
        is SaveWay.Free -> Saving(freeSaveState(way.id, free.saving, free.saved, have), { free.save(t) })
        is SaveWay.Site -> {
            val d = rememberDownloads()
            val state = siteSaveState(way.url, d.jobs, have, d.ready, d.supported) ?: return null
            if (state.at == SaveIs.Off) Saving(state, { Nav.go(Route.Settings("Services")) })
            else Saving(state, { start(app, d, way.url, false) }, if (way.service == "youtube" && d.ready) ({ start(app, d, way.url, true) }) else null)
        }
    }
}

private fun start(app: AppState, d: Downloads, url: String, video: Boolean) {
    // In the app's own scope: a menu closes as soon as you pick a line.
    app.scope.launch {
        try {
            d.start(url, video)
        } catch (e: Exception) {
            app.showToast(e.message ?: "That download didn't start")
        }
    }
}

/** A round Save button, for the mini player and lists. */
@Composable
fun SaveIcon(t: Track) {
    val s = rememberSaving(t) ?: return
    if (s.state.at == SaveIs.Off) return
    IconButton(onClick = s.save, enabled = !s.state.busyOrDone) {
        when {
            s.state.at == SaveIs.Saving -> CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = P.pal.accentInk.color())
            s.state.done -> Icon(Icons.Filled.CheckCircle, "${t.displayTitle}: ${s.state.label}", tint = P.pal.accentInk.color())
            else -> Icon(Icons.Filled.Download, "Save ${t.displayTitle} to your library", tint = P.pal.ink2.color())
        }
    }
}

/** A labelled Save button, for Song info. */
@Composable
fun SaveButton(t: Track, modifier: Modifier = Modifier) {
    val s = rememberSaving(t) ?: return
    Btn(s.state.label, primary = !s.state.busyOrDone, enabled = !s.state.busyOrDone, modifier = modifier, onClick = s.save)
}

/** Save song (and Save video, from YouTube) at the top of a song's menu. */
@Composable
fun SaveMenuItems(t: Track, close: () -> Unit) {
    val s = rememberSaving(t) ?: return
    DropdownMenuItem({ Text(s.state.label) }, { close(); s.save() }, enabled = !s.state.busyOrDone)
    s.video?.let { DropdownMenuItem({ Text("Save video") }, { close(); it() }) }
    HorizontalDivider()
}
