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
import org.fluidmusic.android.data.CoverVersions
import org.fluidmusic.android.data.FoundSong
import org.fluidmusic.android.data.HiddenFile
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.SongLookup
import org.fluidmusic.android.data.usable
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.data.friendlyPath
import org.fluidmusic.android.data.sourceName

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
    /** The page the song came from. */
    val source: String = "",
) {
    companion object {
        fun of(t: Track) = SongFields(
            t.title.orEmpty(), t.artist.orEmpty(), t.album.orEmpty(), t.album_artist.orEmpty(), t.genre.orEmpty(),
            t.year?.toString().orEmpty(), t.track_no?.toString().orEmpty(), t.disc_no?.toString().orEmpty(),
            t.source.orEmpty(),
        )

        /**
         * Every value the services found for one field (read by [of]), each
         * once with who found it, most found first, leaving out [current].
         */
        fun choices(found: List<FoundSong>, current: String, of: (FoundSong) -> Any?): List<Pair<String, List<String>>> {
            val out = mutableListOf<Pair<String, MutableList<String>>>()
            for (r in found) {
                val v = of(r)?.toString()?.trim().orEmpty()
                if (v.isEmpty() || v.equals(current.trim(), ignoreCase = true)) continue
                val same = out.firstOrNull { it.first.equals(v, ignoreCase = true) }
                if (same != null) { if (r.source !in same.second) same.second.add(r.source) } else out.add(v to mutableListOf(r.source))
            }
            return out.sortedByDescending { it.second.size }.take(6)
        }
    }

    /** Fills in what [f] knows, keeping what it doesn't. */
    fun with(f: FoundSong) = copy(
        source = f.link ?: source,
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
        text("source", source, before.source)
    }
}

@Composable
private fun LabeledField(
    label: String,
    value: String,
    digits: Boolean = false,
    modifier: Modifier = Modifier,
    max: Int = 200,
    was: String? = null,
    choices: List<Pair<String, List<String>>> = emptyList(),
    onChange: (String) -> Unit,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Muted(label, 12.sp)
        if (LocalTv.current) TvTextField(value, onChange, label)
        else Field(value, { onChange(if (digits) it.filter(Char::isDigit).take(4) else it.take(max)) }, label)
        // What the services found for this field: tap one to use it.
        val back = was?.takeIf { it.trim() != value.trim() }
        if (choices.isNotEmpty() || back != null) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (back != null) Choice(back.ifEmpty { "(empty)" }, "current") { onChange(back) }
                choices.forEach { (v, from) -> Choice(v, from.joinToString(", ")) { onChange(v) } }
            }
        }
    }
}

@Composable
private fun Choice(value: String, from: String, onPick: () -> Unit) {
    val pal = P.pal
    Row(
        Modifier.tappable(RoundedCornerShape(50), onPick)
            .background(pal.ctl.color(), RoundedCornerShape(50))
            .padding(horizontal = 10.dp, vertical = 5.dp),
    ) {
        T(value, 12.sp, FontWeight.SemiBold, pal.ink2.color(), maxLines = 1)
        T(" · $from", 11.sp, color = pal.muted.color(), maxLines = 1)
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
    /** A picture from the search, saved as the cover with the details. */
    var cover by remember(id) { mutableStateOf<String?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    val site = track.source?.let(::sourceName).orEmpty()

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
        // Where it came from, and its details from there again.
        if (track.source != null) item {
            Section("Source", "Downloaded from $site") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Muted(track.source, 12.sp, maxLines = 2)
                    Btn(if (refreshing) "Refreshing…" else "Refresh from $site", enabled = !refreshing) {
                        refreshing = true
                        err = ""
                        scope.launch {
                            try {
                                val r = app.api!!.refreshFromSource(id)
                                if (r.cover) CoverVersions.bump(id)
                                r.track?.let { f = SongFields.of(it) }
                                app.refreshLibrary().join()
                                app.showToast("Updated from ${r.from}")
                            } catch (e: Exception) {
                                err = e.message ?: "Couldn't refresh."
                            } finally {
                                refreshing = false
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
        }
        item {
            val res = found?.results.orEmpty()
            fun ch(current: String, of: (FoundSong) -> Any?) = SongFields.choices(res, current, of)
            Column(
                Modifier.fillMaxWidth().background(P.pal.card.color(), RoundedCornerShape(16.dp)).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (res.isNotEmpty()) Muted("Tap what was found under a field to use it, or a result below to use all of it.", 12.sp)
                LabeledField("Title", f.title, was = original.title, choices = ch(f.title) { it.title }) { f = f.copy(title = it) }
                LabeledField("Artist", f.artist, was = original.artist, choices = ch(f.artist) { it.artist }) { f = f.copy(artist = it) }
                LabeledField("Album", f.album, was = original.album, choices = ch(f.album) { it.album }) { f = f.copy(album = it) }
                LabeledField("Album artist", f.albumArtist, was = original.albumArtist, choices = ch(f.albumArtist) { it.album_artist }) { f = f.copy(albumArtist = it) }
                LabeledField("Genre", f.genre, was = original.genre, choices = ch(f.genre) { it.genre }) { f = f.copy(genre = it) }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LabeledField("Year", f.year, digits = true, modifier = Modifier.weight(1f)) { f = f.copy(year = it) }
                    LabeledField("Track", f.trackNo, digits = true, modifier = Modifier.weight(1f)) { f = f.copy(trackNo = it) }
                    LabeledField("Disc", f.discNo, digits = true, modifier = Modifier.weight(1f)) { f = f.copy(discNo = it) }
                }
                val numbers = ch(f.year) { it.year }.map { "Year ${it.first}" to it.second } +
                    ch(f.trackNo) { it.track_no }.map { "Track ${it.first}" to it.second } +
                    ch(f.discNo) { it.disc_no }.map { "Disc ${it.first}" to it.second }
                if (numbers.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    numbers.forEach { (label, from) ->
                        Choice(label, from.joinToString(", ")) {
                            val n = label.substringAfter(' ')
                            f = when {
                                label.startsWith("Year") -> f.copy(year = n)
                                label.startsWith("Track") -> f.copy(trackNo = n)
                                else -> f.copy(discNo = n)
                            }
                        }
                    }
                }
                LabeledField("Source link", f.source, max = 2000, was = original.source, choices = ch(f.source) { it.link }) { f = f.copy(source = it.trim()) }
                val covers = res.filter { it.cover != null }.distinctBy { it.cover }
                val api = app.api
                if (covers.isNotEmpty() && api != null) {
                    Muted("Cover", 12.sp)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        CoverChoice(cover == null, "current", { cover = null }) { TrackCover(track, 64.dp, 8.dp) }
                        covers.forEach { r ->
                            CoverChoice(cover == r.cover, r.source, { cover = r.cover }) {
                                AsyncImage(model = api.mediaImageUrl(r.cover!!), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(64.dp).clip(RoundedCornerShape(8.dp)))
                            }
                        }
                    }
                }
                if (err.isNotEmpty()) T(err, 13.sp, color = Color(0xFFFF6961))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Btn(if (saving) "Saving…" else "Save", primary = true, enabled = (changes.isNotEmpty() || cover != null) && !saving) {
                        saving = true
                        err = ""
                        scope.launch {
                            try {
                                val r = if (changes.isNotEmpty()) app.api!!.editTags(id, changes) else null
                                cover?.let {
                                    app.api!!.setPicture(id, it)
                                    CoverVersions.bump(id)
                                    cover = null
                                }
                                // The new details are in the library before going back, so
                                // every screen (Now playing too) shows them.
                                app.refreshLibrary().join()
                                app.showToast(
                                    if (r?.saved_in == "library") "Saved. Android doesn't let apps change this file, so FluidMusic keeps the details."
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
                    if (changes.isNotEmpty() || cover != null) Btn("Undo changes") { f = original; picked = -1; cover = null }
                }
            }
        }

        // Look it up online, when Song details is on in Settings › Sources.
        if (!lookups) item {
            Section("Find details online") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Muted("Song details is turned off in Settings › Sources, so nothing is looked up.", 13.sp)
                    Btn("Open Sources") { Nav.go(Route.Settings("Services")) }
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
                if (r.cover != null) cover = r.cover
                app.showToast("Filled in from ${r.source}. Check it, then Save.")
            }
        }

        // Not a song.
        item {
            Section("Not a song?") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Muted("Hide this file from your library: a voice note, a ringtone or a sound from another app. The file isn't deleted. Hidden files are listed in Your Library › Hidden, where you can bring them back.", 13.sp)
                    if (!confirmHide) Btn("Hide from library", danger = true) { confirmHide = true }
                    else Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Btn("Hide it", danger = true) {
                            scope.launch {
                                try {
                                    app.api!!.hide(id)
                                    app.refreshLibrary()
                                    app.showToast("Hidden. Bring it back in Your Library › Hidden.")
                                    Nav.back()
                                } catch (e: Exception) {
                                    err = e.message ?: "Couldn't hide it."
                                }
                            }
                        }
                        Btn("Cancel") { confirmHide = false }
                    }
                    track?.let { t ->
                        Muted("Or delete the file itself. You're asked first.", 13.sp)
                        Btn("Delete song…", danger = true) { DeleteAsk.open = DeleteAsk(t) }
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
private fun CoverChoice(on: Boolean, label: String, onPick: () -> Unit, picture: @Composable () -> Unit) {
    val pal = P.pal
    Column(
        Modifier.tappable(RoundedCornerShape(10.dp), onPick)
            .border(2.dp, if (on) pal.accent.color() else Color.Transparent, RoundedCornerShape(10.dp))
            .padding(4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        picture()
        Muted(label, 11.sp, maxLines = 1)
    }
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
            Muted(if (r.from_source) "this song's source" else "${r.score}% match", 11.sp)
        }
    }
}

