package org.fluidmusic.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.nameParts
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.playback.Playback
import org.fluidmusic.android.ui.adaptive.LocalWindowShape

/** What "Move out of music" offers, with the words on each line. */
val MOVE_OUT = listOf(
    "podcast" to "It's a podcast episode",
    "audiobook" to "It's an audiobook",
    "memo" to "It's a voice memo",
    "sound" to "It's a sound or ringtone",
)

/** Moves a song out of your music as [kind] ("podcast", "memo", …), or hides its file for "hide". */
fun moveOutOfMusic(app: AppState, t: Track, kind: String) {
    if (kind != "hide") {
        app.setKind(t, kind)
        val label = org.fluidmusic.android.data.FILE_KINDS.firstOrNull { it.first == kind }?.second?.lowercase() ?: kind
        app.showToast("${t.displayTitle} is now a $label. Find it in Your Library › Hidden.")
        return
    }
    app.scope.launch {
        try {
            app.api!!.hide(t.id)
            app.refreshLibrary()
            app.showToast("${t.displayTitle} is hidden. The file is kept: put it back in Your Library › Hidden.")
        } catch (e: Exception) {
            app.showToast(e.message ?: "Couldn't hide it")
        }
    }
}

/**
 * A song's menu, one level at a time: the menu itself (about ten lines at
 * most), the playlists, or "Move out of music".
 */
@Composable
fun SongMenu(open: Boolean, t: Track, onClose: () -> Unit, onRemove: (() -> Unit)? = null) {
    val app = LocalApp.current
    var level by remember(open) { mutableStateOf("menu") }
    val close = { level = "menu"; onClose() }
    val mine = app.active?.preview != true && t.isLibrary
    val d = Playback.discovery
    MenuBox(open, t, close) {
        when (level) {
            "playlist" -> {
                Back("Add to playlist") { level = "menu" }
                DropdownMenuItem({ Text("New playlist with this song") }, { close(); app.createPlaylist("New playlist", listOf(t)) })
                app.viewData.playlists.forEach { p ->
                    DropdownMenuItem({ Text(p.name) }, { close(); app.addToPlaylist(p.id, listOf(t)); app.showToast("Added to ${p.name}") })
                }
            }
            "hide" -> {
                Back("${t.displayTitle} isn't a song?") { level = "menu" }
                Muted(
                    "It leaves Home, mixes and your music, and goes to Your Library › Hidden. Nothing is deleted.",
                    12.sp,
                    Modifier.padding(horizontal = 16.dp, vertical = 4.dp).widthIn(max = 280.dp),
                )
                MOVE_OUT.forEach { (k, words) ->
                    DropdownMenuItem({ Text(words) }, { close(); moveOutOfMusic(app, t, k) })
                }
            }
            else -> {
                if (t.external != null && d != null && d.canSave) {
                    DropdownMenuItem({ Text(if (t.external.id in d.saved) "Saved to your library" else "Download to your library") }, { close(); d.save(t) })
                }
                DropdownMenuItem({ Text("Play next") }, { close(); Playback.playNext(t) })
                DropdownMenuItem({ Text("Add to queue") }, { close(); Playback.addToQueue(t) })
                if (app.active?.preview != true && t.external == null) {
                    DropdownMenuItem({ Text("Add to playlist") }, { level = "playlist" }, trailingIcon = { Arrow() })
                }
                DropdownMenuItem({ Text("Start a mix from this song") }, {
                    close()
                    if (d != null) app.scope.launch { Playback.playTracks(d.songMix(t)); app.showToast("Playing a mix from ${t.displayTitle}") }
                })
                if (onRemove != null) DropdownMenuItem({ Text("Remove from this playlist") }, { close(); onRemove() })
                HorizontalDivider()
                val by = t.nameParts(app.knownArtists).mapNotNull { it.to }
                by.forEach { a ->
                    DropdownMenuItem({ Text(if (by.size > 1) "Go to ${a.name}" else "Go to artist") }, { close(); openArtist(app, a) })
                }
                t.album_id?.let { id -> DropdownMenuItem({ Text("Go to album") }, { close(); Nav.go(Route.Album(id)) }) }
                DropdownMenuItem({ Text(if (t.isLibrary && canManage(app)) "Song info and edit" else "Song info") }, { close(); Nav.go(Route.SongInfo(t.id)) })
                if (t.isLibrary) DropdownMenuItem({ Text("Lyrics: find or edit") }, { close(); Nav.go(Route.Lyrics(t.id)) })
                if (mine) {
                    HorizontalDivider()
                    if (app.kindOf(t) != "song") {
                        DropdownMenuItem({ Text("It's a song: put it back in my music") }, {
                            close()
                            app.setKind(t, "song")
                            app.showToast("${t.displayTitle} is back in your music")
                        })
                    } else {
                        DropdownMenuItem({ Text("Move out of music") }, { level = "hide" }, trailingIcon = { Arrow() })
                    }
                    if (canManage(app)) {
                        DropdownMenuItem({ Text("Hide from library") }, { close(); moveOutOfMusic(app, t, "hide") })
                        DropdownMenuItem({ Text("Delete song…", color = BAD) }, { close(); DeleteAsk.open = DeleteAsk(t) })
                    }
                }
            }
        }
    }
}

/** Phones get a sheet at the bottom with the song on top; wider windows, a menu beside the dots. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MenuBox(open: Boolean, t: Track, close: () -> Unit, lines: @Composable ColumnScope.() -> Unit) {
    if (!LocalWindowShape.current.compact || LocalTv.current) {
        DropdownMenu(open, close, Modifier.widthIn(min = 240.dp), content = lines)
        return
    }
    if (!open) return
    ModalBottomSheet(
        onDismissRequest = close,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = P.pal.side.color(),
        contentColor = P.pal.ink.color(),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TrackCover(t, 48.dp, 6.dp)
            Column(Modifier.weight(1f)) {
                T(t.displayTitle, 16.sp, FontWeight.SemiBold, maxLines = 1)
                ArtistLine(t.nameParts(LocalApp.current.knownArtists), onOpen = close)
            }
        }
        HorizontalDivider()
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), content = lines)
    }
}

@Composable
private fun Back(title: String, onClick: () -> Unit) {
    DropdownMenuItem(
        { Text(title, fontWeight = FontWeight.Bold, maxLines = 2) },
        onClick,
        leadingIcon = { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") },
    )
}

@Composable
private fun Arrow() = Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = P.pal.muted.color())

private val BAD = Color(0xFFFF6961)
