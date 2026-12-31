package org.fluidmusic.android.ui

// Downloading several songs together, in Search and on an artist's page.
// Select puts a box on every song you can download, and a bar at the bottom
// says how many are picked. "Download all songs" takes everything an artist
// released. The same as the desktop app's PickSongs.tsx.

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.CheckBoxOutlineBlank
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.ArtistSong
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.SONGS_MAX
import org.fluidmusic.android.data.SongToGet
import org.fluidmusic.android.data.allToGet

/** The songs picked so far, while [on]. */
class Picker {
    var on by mutableStateOf(false)
        private set
    val picked = mutableStateMapOf<String, SongToGet>()

    fun start() {
        picked.clear()
        on = true
    }

    fun stop() {
        on = false
        picked.clear()
    }

    fun flip(key: String, s: SongToGet) {
        if (picked.remove(key) == null) picked[key] = s
    }
}

fun ExternalHit.pickKey() = "$service:$id"
fun ExternalHit.toGet() = SongToGet(title, artist, duration_ms, url)

/** Whether songs can be downloaded here at all; turning the downloader on may still be needed. */
@Composable
internal fun canDownload(d: Downloads): Boolean = d.supported && d.admin && !LocalApp.current.inDecoy

/** False, and off to where it's turned on, when the downloader is off. */
internal fun downloaderOn(d: Downloads): Boolean {
    if (d.ready) return true
    d.app.showToast("Turn on the YouTube downloader here first, then try again.")
    Nav.go(Route.Settings("Services"))
    return false
}

/** A row to pick: tapping anywhere on it ticks its box. */
@Composable
internal fun PickRow(p: Picker, key: String, s: SongToGet, image: String?, sub: String) {
    val on = key in p.picked
    Row(
        Modifier.fillMaxWidth().tappable { p.flip(key, s) }
            .then(if (on) Modifier.background(P.pal.accent.color().copy(alpha = .16f)) else Modifier)
            .semantics(mergeDescendants = true) { stateDescription = if (on) "Selected" else "Not selected" }
            .padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (on) Icons.Filled.CheckBox else Icons.Filled.CheckBoxOutlineBlank, null, Modifier.size(26.dp), tint = (if (on) P.pal.accentInk else P.pal.muted).color())
        Spacer(Modifier.width(10.dp))
        MediaArt(image, s.title, 44.dp, 4.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(s.title, 15.sp, FontWeight.SemiBold, maxLines = 1)
            Muted(sub, 13.sp, maxLines = 1)
        }
    }
}

/** What's picked, and what to do with it. [all] is every song that can be picked. */
@Composable
internal fun PickBar(p: Picker, d: Downloads, all: List<Pair<String, SongToGet>>) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    val n = p.picked.size
    val every = n > 0 && all.all { it.first in p.picked }
    Column(
        Modifier.fillMaxWidth().padding(10.dp).background(P.pal.card.color(), RoundedCornerShape(16.dp))
            .border(1.dp, P.pal.line.color(), RoundedCornerShape(16.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            T(if (n == 0) "Pick the songs to download" else "${songCount(n)} selected", 14.sp, FontWeight.Bold, modifier = Modifier.weight(1f))
            Box(Modifier.tappable { p.picked.clear(); if (!every) p.picked.putAll(all) }.padding(8.dp)) {
                T(if (every) "Select none" else "Select all ${all.size}", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color())
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn(if (busy) "Starting…" else "Download", primary = true, enabled = n > 0 && !busy) {
                busy = true
                scope.launch {
                    try {
                        d.startSongs(p.picked.values.toList())
                        p.stop()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        d.app.showToast(e.message ?: "Those downloads didn't start")
                    } finally {
                        busy = false
                    }
                }
            }
            Btn("Cancel") { p.stop() }
        }
    }
}

/** "Download all songs": asks first, once it knows how many there are. [songs] is read only while asking when it's not on the page. */
@Composable
internal fun DownloadArtistButton(name: String, d: Downloads, primary: Boolean = false, songs: @Composable () -> ArtistSongsState) {
    var open by remember(name) { mutableStateOf(false) }
    if (!canDownload(d)) return
    Btn("Download all songs", primary = primary) { if (downloaderOn(d)) open = true }
    if (open) DownloadArtistDialog(name, d, songs()) { open = false }
}

@Composable
private fun DownloadArtistDialog(name: String, d: Downloads, s: ArtistSongsState, close: () -> Unit) {
    val scope = rememberCoroutineScope()
    var originals by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val list: List<ArtistSong> = s.list
    val all = remember(list) { list.allToGet(false) }
    val fewer = remember(list) { list.allToGet(true) }
    val get = if (originals) fewer else all
    val n = minOf(get.size, SONGS_MAX)
    AlertDialog(
        onDismissRequest = close,
        title = { Text("Download every song by $name?") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Muted(
                    when {
                        s.loading -> "Finding their songs…" + if (all.isEmpty()) "" else " ${all.size} so far"
                        all.isEmpty() -> "There are no songs by $name to download that you don't have."
                        else -> "${songCount(n)} will download into your library, one after the other. Songs you have are skipped. You can stop them any time in Your Library." +
                            if (d.local) " Keep FluidMusic open until they're done." else ""
                    },
                    14.sp,
                )
                if (!s.loading && get.size > n) Muted("That's the first $n of ${get.size}. Do this again afterwards for the rest.", 14.sp)
                if (!s.loading && s.failed) Muted("Some of their songs couldn't be loaded, so they're not counted.", 14.sp)
                if (!s.loading && all.size > fewer.size) Row(Modifier.tappable { originals = !originals }, verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(originals, { originals = it })
                    Muted("Leave out remixes and live versions (${all.size - fewer.size})", 14.sp)
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = !s.loading && n > 0 && !busy,
                onClick = {
                    busy = true
                    scope.launch {
                        try {
                            d.startSongs(get)
                            close()
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            d.app.showToast(e.message ?: "Those downloads didn't start")
                        } finally {
                            busy = false
                        }
                    }
                },
            ) { Text(if (busy) "Starting…" else if (s.loading || n == 0) "Download" else "Download ${songCount(n)}") }
        },
        dismissButton = { TextButton(onClick = close) { Text("Cancel") } },
    )
}

/** The bar under an artist's page while songs are being picked. */
internal fun ArtistSongsState.pickBar(d: Downloads): (@Composable () -> Unit)? = if (pick.on) ({ PickBar(pick, d, pickable) }) else null
