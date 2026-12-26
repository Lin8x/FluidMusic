package org.fluidmusic.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.VisibilityOff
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.NamePart
import org.fluidmusic.android.data.nameParts
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.BlockedSong
import org.fluidmusic.android.data.DeletedSong
import org.fluidmusic.android.data.HiddenFile
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.playback.Playback

/** "Podcast episode" → "Podcast episodes": the headings on Hidden, in the menu's order. */
val HIDDEN_GROUPS = listOf(
    "memo" to "Voice memos",
    "podcast" to "Podcast episodes",
    "audiobook" to "Audiobooks",
    "sound" to "Sounds and other",
)

/** Songs you marked as something other than a song. */
fun notSongs(app: AppState): List<Track> = app.allVisibleTracks.filter { app.trackKey(it) in app.notMusic }

/** Files hidden on the server (admin), loaded once per screen; empty when this connection can't see them. */
@Composable
fun rememberHiddenFiles(app: AppState, rev: Int = 0): List<HiddenFile>? {
    var list by remember { mutableStateOf<List<HiddenFile>?>(null) }
    LaunchedEffect(app.conn?.url, rev, app.tracks) {
        list = if (!canManage(app)) emptyList() else runCatching { app.api?.hidden() ?: emptyList() }.getOrDefault(emptyList())
    }
    return list
}

/** Deleted songs kept from coming back (admin); empty when this connection can't see them. */
@Composable
fun rememberBlockedSongs(app: AppState, rev: Int = 0): List<BlockedSong> {
    var list by remember { mutableStateOf<List<BlockedSong>>(emptyList()) }
    LaunchedEffect(app.conn?.url, rev, app.tracks) {
        list = if (!canManage(app)) emptyList() else runCatching { app.api?.blocked() ?: emptyList() }.getOrDefault(emptyList())
    }
    return list
}

/** Deleted songs that can still be put back (admin); empty when this connection can't see them. */
@Composable
fun rememberDeletedSongs(app: AppState): List<DeletedSong> {
    var list by remember { mutableStateOf<List<DeletedSong>>(emptyList()) }
    LaunchedEffect(app.conn?.url, RestoreAsk.changes, app.tracks) {
        list = if (!canManage(app)) emptyList() else runCatching { app.api?.deleted() ?: emptyList() }.getOrDefault(emptyList())
    }
    return list
}

/** Deleted songs as Hidden lists them: the ones deleted together under one name. */
fun deletedGroups(list: List<DeletedSong>): List<Pair<String?, List<DeletedSong>>> =
    list.groupBy { it.batch?.id ?: it.id }.values.map { songs -> songs.first().batch?.name.takeIf { songs.size > 1 } to songs }

/**
 * Your Library › Hidden: every file kept out of your music, grouped by why,
 * each with Put back and Delete, the songs deleted in the last 30 days with Restore,
 * and the deleted songs kept from coming back.
 */
@Composable
fun HiddenScreen() {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var rev by remember { mutableIntStateOf(0) }
    var only by remember { mutableStateOf<String?>(null) }
    val files = rememberHiddenFiles(app, rev + RestoreAsk.changes)
    val blocked = rememberBlockedSongs(app, rev + RestoreAsk.changes)
    val deleted = rememberDeletedSongs(app)
    val songs = notSongs(app)
    val groups = HIDDEN_GROUPS.map { (k, title) -> Triple(k, title, songs.count { app.kindOf(it) == k }) } +
        Triple("hidden", "Just hidden", files?.size ?: 0) +
        Triple("deleted", "Recently deleted", deleted.size) +
        Triple("blocked", "Deleted, kept from coming back", blocked.size)
    val present = groups.filter { it.third > 0 }
    val total = present.sumOf { it.third }
    Page {
        item {
            T("Hidden", 28.sp, FontWeight.ExtraBold)
            Spacer(Modifier.height(4.dp))
            Muted("Files kept out of Home, mixes and your music. They stay on disk until you delete them. Put one back to make it a song again. Deleted songs stay here for 30 days, so you can restore them.", 13.sp)
            if (files != null && total == 0) {
                Muted("Nothing is hidden. To hide a voice memo, a podcast episode or a sound, open a song's menu and choose Move out of music or Hide from library.", 14.sp, Modifier.padding(vertical = 16.dp))
            }
            if (present.size > 1) {
                Spacer(Modifier.height(12.dp))
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    HidChip("All $total", only == null) { only = null }
                    present.forEach { (k, title, n) -> HidChip("$title $n", only == k) { only = if (only == k) null else k } }
                }
            }
        }
        present.filter { only == null || it.first == only }.forEach { (k, title, n) ->
            item {
                val what = if (k == "deleted" || k == "blocked") "song" else "file"
                Section(title, if (n == 1) "1 $what" else "$n ${what}s") {
                    Column(Modifier.fillMaxWidth().background(P.pal.card.color(), RoundedCornerShape(14.dp))) {
                        if (k == "deleted") {
                            deletedGroups(deleted).forEachIndexed { i, (name, list) ->
                                if (i > 0) Line()
                                if (name != null) {
                                    val all = "${list.size} songs by $name"
                                    HidRow(name, emptyList(), "${list.size} songs deleted together", null, "Restore all", icon = Icons.Filled.Delete, onDelete = { DeleteAsk.open = DeleteAsk(list, all) }) {
                                        RestoreAsk.open = RestoreAsk(list.map { it.id }, all)
                                    }
                                    Line()
                                }
                                list.forEachIndexed { j, d ->
                                    if (j > 0) Line()
                                    val called = d.title ?: d.name
                                    val days = d.daysLeft()
                                    HidRow(called, nameParts(d.artist, app.knownArtists), if (days == 1) "1 day left" else "$days days left", null, "Restore", icon = Icons.Filled.Delete, onDelete = { DeleteAsk.open = DeleteAsk(listOf(d), called) }) {
                                        RestoreAsk.open = RestoreAsk(listOf(d.id), called)
                                    }
                                }
                            }
                        } else if (k == "blocked") {
                            blocked.forEachIndexed { i, b ->
                                if (i > 0) Line()
                                HidRow(b.title ?: b.name, nameParts(b.artist, app.knownArtists), if (b.title != null) "" else b.name, null, "Allow again") {
                                    scope.launch {
                                        val err = runCatching { app.api!!.unblock(b.id) }.exceptionOrNull()?.message
                                        app.showToast(err ?: "${b.title ?: b.name} can be added again")
                                        rev++
                                    }
                                }
                            }
                        } else if (k == "hidden") {
                            files.orEmpty().forEachIndexed { i, h ->
                                if (i > 0) Line()
                                HidRow(h.title ?: h.name, nameParts(h.artist, app.knownArtists), if (h.exists) h.name else "File not found", null, onDelete = { DeleteAsk.open = DeleteAsk(h) }) {
                                    scope.launch { putBack(app, h) }
                                }
                            }
                        } else {
                            songs.filter { app.kindOf(it) == k }.forEachIndexed { i, t ->
                                if (i > 0) Line()
                                HidRow(t.displayTitle, t.nameParts(app.knownArtists), formatTime(t.duration_ms / 1000), t, onDelete = if (canManage(app)) ({ DeleteAsk.open = DeleteAsk(t) }) else null) {
                                    app.setKind(t, "song")
                                    app.showToast("${t.displayTitle} is back in your music")
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Line() = Box(Modifier.fillMaxWidth().padding(horizontal = 14.dp).height(1.dp).background(P.pal.ctl.color()))

@Composable
private fun HidRow(title: String, by: List<NamePart>, rest: String, t: Track?, action: String = "Put back", icon: ImageVector = Icons.Filled.VisibilityOff, onDelete: (() -> Unit)? = null, putBack: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (t != null) {
            Box(Modifier.tappable { Playback.playTracks(listOf(t)) }) { TrackCover(t, 40.dp) }
        } else {
            Box(Modifier.size(40.dp).background(P.pal.ctl.color(), RoundedCornerShape(6.dp)), contentAlignment = Alignment.Center) {
                Icon(icon, null, tint = P.pal.muted.color(), modifier = Modifier.size(18.dp))
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(title, 14.sp, FontWeight.SemiBold, maxLines = 1)
            ArtistLine(by, if (by.isEmpty() || rest.isEmpty()) rest else " · $rest", size = 12.sp)
        }
        if (onDelete != null) {
            Box(Modifier.size(42.dp).tappable(RoundedCornerShape(21.dp)) { onDelete() }, contentAlignment = Alignment.Center) {
                Icon(Icons.Filled.Delete, "Delete $title", tint = Color(0xFFFF6961), modifier = Modifier.size(20.dp))
            }
            Spacer(Modifier.width(4.dp))
        }
        Btn(action, onClick = putBack)
    }
}

@Composable
private fun HidChip(label: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.height(34.dp).tappable(RoundedCornerShape(17.dp)) { onClick() }.background(if (on) P.pal.ink.color() else P.pal.ctl.color()).padding(horizontal = 14.dp),
        contentAlignment = Alignment.Center,
    ) { T(label, 13.sp, FontWeight.SemiBold, if (on) P.pal.bg.color() else P.pal.ink.color()) }
}
