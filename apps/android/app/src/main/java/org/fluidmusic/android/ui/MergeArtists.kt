package org.fluidmusic.android.ui

// Merge artists: the same artist under another name, or from another platform,
// whatever the two names are. The same as the desktop app's Merge artists
// button (ArtistEdit.tsx): pick the other artist, then the name to keep. On the
// page of an artist you have no songs by, pick the artist in your library they
// belong to. Typing a name that isn't in your library keeps it as another name.

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.Artist
import org.fluidmusic.android.data.foldText

/**
 * Merges the artist called [name] with another one. [id] is theirs when
 * they're in your library, null on the page of an artist you have no songs by.
 */
@Composable
fun MergeArtistsDialog(name: String, id: Long?, onClose: () -> Unit) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var words by remember { mutableStateOf("") }
    var pick by remember { mutableStateOf<Artist?>(null) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    val w = foldText(words).split(Regex("\\s+")).filter { it.isNotEmpty() }
    val list = app.visibleArtists.filter { it.id != id && w.all { x -> foldText(it.name).contains(x) } }.take(40)
    val typed = words.trim()
    val known = typed.isEmpty() || typed.equals(name, true) || app.visibleArtists.any { it.name.equals(typed, true) }

    fun run(toast: String, goTo: Long, f: suspend () -> Unit) {
        busy = true
        err = ""
        scope.launch {
            try {
                f()
                app.refreshLibrary().join()
                app.showToast(toast)
                onClose()
                Nav.go(Route.Artist(goTo))
            } catch (e: Exception) {
                err = e.message ?: "Couldn't merge them"
            } finally {
                busy = false
            }
        }
    }

    val other = pick
    if (other != null && id != null) {
        // Both are in your library: which name stays?
        AlertDialog(
            onDismissRequest = { if (!busy) pick = null },
            title = { Text("Which name should stay?") },
            text = {
                Column {
                    Muted("$name and ${other.name} become one artist with all their songs and albums. The other name is kept, so songs saved under it later still go here. Your music files aren't changed.")
                    MergeErr(err)
                }
            },
            confirmButton = {
                TextButton(enabled = !busy, onClick = { run("${other.name} is now part of $name", id) { app.api!!.mergeArtist(other.id, id) } }) { Text("Keep $name") }
            },
            dismissButton = {
                TextButton(enabled = !busy, onClick = { run("$name is now part of ${other.name}", other.id) { app.api!!.mergeArtist(id, other.id) } }) { Text("Keep ${other.name}") }
            },
        )
        return
    }

    AlertDialog(
        onDismissRequest = { if (!busy) onClose() },
        title = { Text("Merge $name") },
        text = {
            Column {
                Muted(
                    if (id != null) "The same artist under another name, or from another platform? Pick them, whatever the name."
                    else "Is $name the same artist as one in your library, under another name or from another platform? Pick them, and songs you save under $name will go there.",
                )
                Spacer(Modifier.height(10.dp))
                Field(words, { words = it }, if (id != null) "Find an artist, or type another name" else "Find an artist")
                Column(Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState())) {
                    if (id != null && !known) {
                        Column(Modifier.fillMaxWidth().tappable { if (!busy) run("Songs by $typed will show up under $name", id) { app.api!!.addArtistAlias(id, typed) } }.padding(10.dp)) {
                            T("Add “$typed” as another name", 15.sp, FontWeight.SemiBold, P.pal.accentInk.color())
                            Muted("Not in your library yet. Songs you save later under “$typed” will go under $name.", 12.sp)
                        }
                    }
                    if (list.isEmpty()) Muted(if (app.visibleArtists.size <= 1) "No other artists in your library yet." else "No artist by that name.", modifier = Modifier.padding(10.dp))
                    list.forEach { a ->
                        Column(Modifier.fillMaxWidth().tappable {
                            if (busy) return@tappable
                            if (id != null) pick = a
                            else run("$name is now part of ${a.name}", a.id) { app.api!!.addArtistAlias(a.id, name) }
                        }.padding(10.dp)) {
                            T(a.name, 15.sp, maxLines = 1)
                            Muted("${a.album_count} albums · ${a.track_count} songs", 12.sp)
                        }
                    }
                }
                MergeErr(err)
            }
        },
        confirmButton = { TextButton(onClick = onClose, enabled = !busy) { Text("Cancel") } },
    )
}

@Composable
private fun MergeErr(text: String) {
    if (text.isNotEmpty()) T(text, 13.sp, color = Color(0xFFFF6961), modifier = Modifier.padding(top = 6.dp))
}
