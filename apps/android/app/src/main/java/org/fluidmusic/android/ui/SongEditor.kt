package org.fluidmusic.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.FoundSong
import org.fluidmusic.android.data.HiddenFile
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.SongLookup
import org.fluidmusic.android.data.usable
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.data.friendlyPath

// Editing a song's details (with a search on every music service the
// library can ask), and the files kept out of the library.

/** Whether this device may change the library: its own library, or a server where it's an admin. */
fun canManage(app: AppState): Boolean = !app.inDecoy && (app.conn?.local == true || app.me?.role == "admin")

/** The editable details of a song, as text in the form. */
data class SongFields(
    val title: String = "",
    val artist: String = "",
    val album: String = "",
    val albumArtist: String = "",
    val genre: String = "",
    val year: String = "",
    val trackNo: String = "",
    val discNo: String = "",
) {
    companion object {
        fun of(t: Track) = SongFields(
            t.title.orEmpty(), t.artist.orEmpty(), t.album.orEmpty(), t.album_artist.orEmpty(), t.genre.orEmpty(),
            t.year?.toString().orEmpty(), t.track_no?.toString().orEmpty(), t.disc_no?.toString().orEmpty(),
        )
    }

    /** Fills in what [f] knows, keeping what it doesn't. */
    fun with(f: FoundSong) = copy(
        title = f.title,
        artist = f.artist ?: artist,
        album = f.album ?: album,
        albumArtist = f.album_artist ?: albumArtist,
        genre = f.genre ?: genre,
        year = f.year?.toString() ?: year,
        trackNo = f.track_no?.toString() ?: trackNo,
        discNo = f.disc_no?.toString() ?: discNo,
    )

    /** The fields that differ from [before], for the API: blank text removes a field. */
    fun changes(before: SongFields) = buildJsonObject {
        fun text(key: String, now: String, was: String) {
            if (now.trim() != was.trim()) put(key, if (now.isBlank()) JsonNull else JsonPrimitive(now.trim()))
        }
        fun number(key: String, now: String, was: String) {
            if (now.trim() != was.trim()) put(key, now.trim().toIntOrNull()?.let { JsonPrimitive(it) } ?: JsonNull)
        }
        text("title", title, before.title)
        text("artist", artist, before.artist)
        text("album", album, before.album)
        text("album_artist", albumArtist, before.albumArtist)
        text("genre", genre, before.genre)
        number("year", year, before.year)
        number("track_no", trackNo, before.trackNo)
        number("disc_no", discNo, before.discNo)
    }
}

@Composable
private fun LabeledField(label: String, value: String, digits: Boolean = false, modifier: Modifier = Modifier, onChange: (String) -> Unit) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Muted(label, 12.sp)
        if (LocalTv.current) TvTextField(value, onChange, label)
        else Field(value, { onChange(if (digits) it.filter(Char::isDigit).take(4) else it.take(200)) }, label)
    }
}

/**
 * The song's details as a form you can save. [top] replaces the heading, so
 * Song info can put its tabs there.
 */
@Composable
fun SongEditor(id: Long, top: (LazyListScope.() -> Unit)? = null) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    val track = app.tracks.firstOrNull { it.id == id }
    if (track == null || !canManage(app)) {
        Page {
            item { Back() }
            item { T("This song isn't in the library any more.", 16.sp, FontWeight.SemiBold) }
        }
        return
    }
    val original = remember(track) { SongFields.of(track) }
    var f by remember(id) { mutableStateOf(original) }
    var saving by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    var query by remember(id) { mutableStateOf("") }
    var searching by remember { mutableStateOf(false) }
    var found by remember(id) { mutableStateOf<SongLookup?>(null) }
    var picked by remember(id) { mutableIntStateOf(-1) }
    var confirmHide by remember { mutableStateOf(false) }

    val search: () -> Unit = {
        if (!searching) {
            searching = true
            err = ""
            scope.launch {
                try {
                    found = app.api!!.lookupSong(id, query.ifBlank { null })
                    picked = -1
                } catch (e: Exception) {
                    err = e.message ?: "Couldn't search right now."
                } finally {
                    searching = false
                }
            }
        }
    }
    val changes = f.changes(original)

    val lookups = app.settings.usable(ServiceIds.DETAILS)
    Page {
        if (top != null) top() else item { Back() }
        if (top == null) item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TrackCover(track, 64.dp, 8.dp)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    T("Edit details", 24.sp, FontWeight.ExtraBold)
                    Muted("${formatTime(track.duration_ms / 1000)} · ${track.codec}", 13.sp)
                }
            }
            Spacer(Modifier.height(16.dp))
        }
        item {
            Column(
                Modifier.fillMaxWidth().background(P.pal.card.color(), RoundedCornerShape(16.dp)).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                LabeledField("Title", f.title) { f = f.copy(title = it) }
                LabeledField("Artist", f.artist) { f = f.copy(artist = it) }
                LabeledField("Album", f.album) { f = f.copy(album = it) }
                LabeledField("Album artist", f.albumArtist) { f = f.copy(albumArtist = it) }
                LabeledField("Genre", f.genre) { f = f.copy(genre = it) }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LabeledField("Year", f.year, digits = true, modifier = Modifier.weight(1f)) { f = f.copy(year = it) }
                    LabeledField("Track", f.trackNo, digits = true, modifier = Modifier.weight(1f)) { f = f.copy(trackNo = it) }
                    LabeledField("Disc", f.discNo, digits = true, modifier = Modifier.weight(1f)) { f = f.copy(discNo = it) }
                }
                if (err.isNotEmpty()) T(err, 13.sp, color = Color(0xFFFF6961))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Btn(if (saving) "Saving…" else "Save", primary = true, enabled = changes.isNotEmpty() && !saving) {
                        saving = true
                        err = ""
                        scope.launch {
                            try {
                                val r = app.api!!.editTags(id, changes)
                                app.refreshLibrary()
                                app.showToast(
                                    if (r.saved_in == "library") "Saved. Android doesn't let apps change this file, so FluidMusic keeps the details."
                                    else "Saved into the song file",
                                )
                                Nav.back()
                            } catch (e: Exception) {
                                err = e.message ?: "Couldn't save."
                            } finally {
                                saving = false
                            }
                        }
                    }
                    if (changes.isNotEmpty()) Btn("Undo changes") { f = original; picked = -1 }
                }
            }
        }

        // Look it up online, when Song details is on in Settings › Services.
        if (!lookups) item {
            Section("Find details online") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Muted("Song details is turned off in Settings › Services, so nothing is looked up.", 13.sp)
                    Btn("Open Services") { Nav.go(Route.Settings("Services")) }
                }
            }
        }
        if (lookups) item {
            Section("Find details online", "MusicBrainz, iTunes, Deezer and more") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Muted("Searches every music service FluidMusic can ask, all at once. Only the search words are sent, through your library.", 13.sp)
                    if (LocalTv.current) TvTextField(query, { query = it }, "Artist and title (optional)")
                    else Field(query, { query = it.take(200) }, "Artist - title (blank: use this song's)", onDone = search)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Btn(if (searching) "Searching…" else "Search", primary = true, enabled = !searching, onClick = search)
                        found?.let { r -> Muted("${r.results.size} found for “${r.query}”", 12.sp, maxLines = 1) }
                    }
                    found?.let { r ->
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            r.sources.forEach { s ->
                                val ok = s.error == null
                                T(
                                    if (ok) "${s.source} · ${s.found}" else "${s.source}: ${s.error}",
                                    11.sp, FontWeight.SemiBold,
                                    if (ok && s.found > 0) P.pal.ink2.color() else P.pal.muted.color(),
                                    modifier = Modifier.background(P.pal.ctl.color(), RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp),
                                )
                            }
                        }
                        if (r.results.isEmpty()) Muted("Nothing found. Try typing the artist and the title, like “Artist - Song”.")
                    }
                }
            }
        }
        val results = if (lookups) found?.results.orEmpty() else emptyList()
        items(results.size) { i ->
            val r = results[i]
            FoundRow(r, picked == i) {
                picked = i
                f = f.with(r)
                app.showToast("Filled in from ${r.source}. Check it, then Save.")
            }
        }

        // Not a song.
        item {
            Section("Not a song?") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Muted("Hide this file from your library: a voice note, a ringtone or a sound from another app. The file isn't deleted. Hidden files are listed in Settings › Music folders, where you can bring them back.", 13.sp)
                    if (!confirmHide) Btn("Hide from library", danger = true) { confirmHide = true }
                    else Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Btn("Hide it", danger = true) {
                            scope.launch {
                                try {
                                    app.api!!.hide(id)
                                    app.refreshLibrary()
                                    app.showToast("Hidden. Bring it back in Settings › Music folders.")
                                    Nav.back()
                                } catch (e: Exception) {
                                    err = e.message ?: "Couldn't hide it."
                                }
                            }
                        }
                        Btn("Cancel") { confirmHide = false }
                    }
                }
            }
            Spacer(Modifier.height(40.dp))
        }
    }
}

@Composable
internal fun Back() {
    Row(
        Modifier.tappable(RoundedCornerShape(18.dp)) { Nav.back() }.padding(end = 12.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, null, tint = P.pal.accentInk.color())
        T("Back", 15.sp, FontWeight.SemiBold, P.pal.accentInk.color())
    }
    Spacer(Modifier.height(8.dp))
}

@Composable
private fun FoundRow(r: FoundSong, picked: Boolean, onPick: () -> Unit) {
    val app = LocalApp.current
    val pal = P.pal
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp).tappable(RoundedCornerShape(14.dp), onPick)
            .background(pal.card.color())
            .border(1.dp, if (picked) pal.accent.color() else Color.Transparent, RoundedCornerShape(14.dp))
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(52.dp).clip(RoundedCornerShape(8.dp)).background(pal.ctl.color()), contentAlignment = Alignment.Center) {
            T(r.source.take(1), 18.sp, FontWeight.Bold, pal.ink2.color())
            val api = app.api
            if (api != null && r.cover != null) {
                AsyncImage(model = api.mediaImageUrl(r.cover), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            T(r.title, 15.sp, FontWeight.SemiBold, maxLines = 1)
            Muted(listOfNotNull(r.artist, r.album).joinToString(" · ").ifEmpty { "No artist or album" }, 13.sp, maxLines = 1)
            val extra = listOfNotNull(
                r.year?.toString(), r.genre, r.track_no?.let { "track $it" },
                r.duration_ms?.let { formatTime(it / 1000) },
            ).joinToString(" · ")
            if (extra.isNotEmpty()) Muted(extra, 12.sp, maxLines = 1)
        }
        Column(horizontalAlignment = Alignment.End) {
            T(r.source, 11.sp, FontWeight.Bold, pal.accentInk.color())
            Muted("${r.score}% match", 11.sp)
        }
    }
}

/** Files kept out of the library, each with a way to bring it back. */
@Composable
fun HiddenFiles() {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    val pal = P.pal
    if (!canManage(app)) return
    var list by remember { mutableStateOf<List<HiddenFile>?>(null) }
    var rev by remember { mutableIntStateOf(0) }
    var err by remember { mutableStateOf("") }
    LaunchedEffect(app.conn?.url, rev) {
        list = try { app.api?.hidden() } catch (e: Exception) { err = e.message ?: ""; emptyList() }
    }
    Column(Modifier.fillMaxWidth().padding(top = 18.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.VisibilityOff, null, tint = pal.muted.color(), modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            T("Hidden files", 15.sp, FontWeight.Bold, modifier = Modifier.weight(1f))
            list?.let { Muted(if (it.isEmpty()) "None" else "${it.size}", 13.sp) }
        }
        Muted("Files you hid aren't treated as songs. They stay where they are. Hide a file from a song's menu › Edit details.", 12.sp)
        val l = list
        if (l != null && l.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().background(pal.card.color(), RoundedCornerShape(14.dp))) {
                l.forEachIndexed { i, h ->
                    if (i > 0) Box(Modifier.fillMaxWidth().padding(horizontal = 14.dp).height(1.dp).background(pal.ctl.color()))
                    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            T(h.title ?: h.name, 14.sp, FontWeight.SemiBold, maxLines = 1)
                            Muted(
                                (if (h.exists) "" else "File not found · ") + friendlyPath(h.path),
                                12.sp, maxLines = 2,
                            )
                        }
                        T(
                            "Unhide", 13.sp, FontWeight.SemiBold, pal.accentInk.color(),
                            modifier = Modifier.tappable {
                                scope.launch {
                                    err = runCatching { app.api!!.unhide(h.path) }.exceptionOrNull()?.message ?: ""
                                    if (err.isEmpty()) app.showToast("${h.title ?: h.name} is back in your library")
                                    app.refreshLibrary()
                                    rev++
                                }
                            }.padding(8.dp),
                        )
                    }
                }
            }
        }
        if (err.isNotEmpty()) T(err, 13.sp, color = Color(0xFFFF6961))
    }
}
