package org.fluidmusic.android.ui

import org.fluidmusic.android.data.isInstrumental
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.fluidmusic.android.data.nameParts
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.OnlineAbout
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.formatFormat
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.data.hasAbout
import org.fluidmusic.android.data.infoTrack
import org.fluidmusic.android.data.saveWay
import org.fluidmusic.android.data.sourceName
import org.fluidmusic.android.playback.Playback

// Song info: Details (editable where you manage the library), File and
// History, for any song, including the one playing right now. Opened from
// Now playing's info button and from every song's menu.

/** The rows of each tab, worked out from the track (no Compose, so it can be tested). */
object SongInfoRows {
    fun details(t: Track): List<Pair<String, String>> = when {
        t.radio != null -> listOfNotNull(
            "Station" to t.displayTitle,
            t.radio.country?.let { "Country" to it },
            t.radio.tags.takeIf { it.isNotEmpty() }?.let { "Genres" to it.take(5).joinToString(", ") },
            t.radio.homepage?.let { "Website" to it },
        )
        t.podcast != null -> listOfNotNull(
            "Episode" to t.displayTitle,
            "Show" to t.podcast.show,
            t.podcast.published?.let { "Published" to it },
        )
        t.external != null -> online(t, null)
        else -> listOfNotNull(
            "Title" to t.displayTitle,
            "Artist" to t.displayArtist,
            t.album?.let { "Album" to it },
            t.album_artist?.let { "Album artist" to it },
            t.genre?.let { "Genre" to it },
            t.year?.let { "Year" to it.toString() },
            t.track_no?.let { "Track" to it.toString() },
            t.disc_no?.let { "Disc" to it.toString() },
        )
    }

    /** A song online: what the search found, and what its page says once that's in. */
    fun online(t: Track, a: OnlineAbout?): List<Pair<String, String>> {
        val title = a?.title ?: t.displayTitle
        // The song's own artist, else who put it up.
        val artist = a?.artist ?: t.artist
        val ms = a?.duration_ms ?: t.duration_ms
        return listOf(
            "Title" to title,
            "Song" to a?.track?.takeIf { it != title },
            "Artist" to artist,
            "Uploaded by" to a?.channel?.takeIf { it != artist },
            "Album" to (a?.album ?: t.album),
            "Genre" to (a?.genre ?: t.genre),
            "Length" to if (ms > 0) formatTime(ms / 1000) else null,
            "Released" to a?.released,
            "Uploaded" to a?.uploaded,
            "Plays" to a?.plays?.let { String.format(java.util.Locale.getDefault(), "%,d", it) },
            "Found on" to t.external?.source,
            // A YouTube song that's playing says "Not saved" there.
            "License" to t.external?.takeIf { !it.id.startsWith("yt-") }?.license,
        ).mapNotNull { (k, v) -> v?.takeIf { it.isNotBlank() }?.let { k to it } }
    }

    fun file(t: Track): List<Pair<String, String>> {
        val gain = { g: Int? -> g?.let { String.format(java.util.Locale.ROOT, "%.2f dB", it / 100.0) } }
        return listOfNotNull(
            "Format" to when {
                t.radio != null -> "Live stream"
                t.external != null -> "${t.external.source} · ${t.external.license}"
                else -> formatFormat(t)
            },
            t.codec.takeIf { it.isNotBlank() }?.let { "Codec" to it },
            t.sample_rate?.let { "Sample rate" to "${it / 1000.0} kHz" },
            t.bit_depth?.let { "Bit depth" to "$it-bit" },
            t.bitrate?.let { "Bitrate" to "$it kbps" },
            if (t.radio == null && t.duration_ms > 0) "Length" to formatTime(t.duration_ms / 1000) else null,
            gain(t.gain_track)?.let { "Volume (song)" to it },
            gain(t.gain_album)?.let { "Volume (album)" to it },
        )
    }
}

/** Song info for any song, in your library or not. */
fun openSongInfo(t: Track) = Nav.go(Route.SongInfo(t.id, t.takeIf { !it.isLibrary }))

/** Song info for a song found online, without playing or downloading it. */
fun openHitInfo(h: ExternalHit) = h.infoTrack().let { Nav.go(Route.SongInfo(it.id, it, h.image)) }

/** Answers from this session, so opening a song again doesn't ask again. */
private val abouts = mutableMapOf<String, OnlineAbout>()

@Composable
private fun OnlineDetails(t: Track) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val page = t.external?.page
    var about by remember(page) { mutableStateOf(page?.let { abouts[it] }) }
    var state by remember(page) { mutableStateOf("") }
    LaunchedEffect(page) {
        val api = app.api
        if (page == null || about != null || api == null || app.inDecoy || !hasAbout(page)) return@LaunchedEffect
        state = "busy"
        state = try {
            val r = api.externalAbout(page)
            Playback.discovery?.log(r.lookups)
            abouts[page] = r.about
            about = r.about
            ""
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            // The site is away, or an older server: what the search found still shows.
            "failed"
        }
    }
    Column(Modifier.fillMaxWidth()) {
        SelectionContainer { Rows(SongInfoRows.online(t, about)) }
        if (state == "busy") Muted("Getting more details from ${sourceName(page ?: "")}…", 13.sp, Modifier.padding(top = 10.dp))
        if (state == "failed") Muted("Couldn't get more details from ${sourceName(page ?: "")}.", 13.sp, Modifier.padding(top = 10.dp))
        about?.description?.let {
            T("Description", 14.sp, FontWeight.Bold, modifier = Modifier.padding(top = 16.dp, bottom = 6.dp))
            SelectionContainer { T(it, 14.sp) }
        }
        SaveButton(t, Modifier.padding(top = 16.dp))
        if (page != null) {
            Spacer(Modifier.height(if (saveWay(t) != null) 10.dp else 16.dp))
            Btn("Open on ${t.external.source}") {
                runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(page))) }
            }
        }
        Muted("Looking at a song here doesn't play or download it.", 12.sp, Modifier.padding(top = 14.dp))
    }
}

private fun findTrack(app: AppState, id: Long): Track? =
    app.tracks.firstOrNull { it.id == id } ?: Playback.queue.firstOrNull { it.id == id }

@Composable
private fun Rows(rows: List<Pair<String, String>>) {
    Column(Modifier.fillMaxWidth().padding(top = 8.dp)) {
        rows.forEachIndexed { i, (k, v) ->
            Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalAlignment = Alignment.Top) {
                Muted(k, 14.sp, Modifier.width(120.dp))
                T(v, 14.sp, FontWeight.SemiBold, modifier = Modifier.weight(1f))
            }
            if (i < rows.lastIndex) HorizontalDivider(color = P.pal.line.color())
        }
    }
}

@Composable
fun SongInfo(id: Long, found: Track? = null, image: String? = null) {
    val app = LocalApp.current
    val t = found ?: findTrack(app, id)
    if (t == null) {
        Page {
            item { Back() }
            item { T("This song isn't here any more.", 16.sp, FontWeight.SemiBold) }
        }
        return
    }
    var tab by rememberSaveable(id) { mutableStateOf("Details") }
    val tabs = if (t.isLibrary) listOf("Details", "File", "History") else if (t.external != null) listOf("Details") else listOf("Details", "File")
    val top: LazyListScope.() -> Unit = {
        item { Back() }
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (image != null) MediaArt(image, t.displayTitle, 64.dp, 8.dp) else TrackCover(t, 64.dp, 8.dp)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    T("Song info", 24.sp, FontWeight.ExtraBold)
                    SongLine(t.isInstrumental) { ArtistLine(t.nameParts(app.knownArtists), before = "${t.displayTitle} · ") }
                }
                LikeButton(t)
            }
            Spacer(Modifier.height(14.dp))
            if (tabs.size > 1) Seg(tabs, tab) { tab = it }
            Spacer(Modifier.height(8.dp))
            // Lyrics sit with the song's other details: find them online, or write and time them yourself.
            if (t.isLibrary) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Muted("Lyrics", 13.sp, Modifier.weight(1f))
                Btn("Find lyrics") { Nav.go(Route.Lyrics(t.id)) }
                if (canManage(app) && !app.inDecoy) Btn("Edit lyrics") { Nav.go(Route.Lyrics(t.id, edit = true)) }
            }
            Spacer(Modifier.height(8.dp))
        }
    }
    // Details you can change: the full editor, with the tabs on top.
    if (tab == "Details" && t.isLibrary && canManage(app) && app.tracks.any { it.id == id }) return SongEditor(id, top)
    Page {
        top()
        when (tab) {
            "File" -> item { Rows(SongInfoRows.file(t)) }
            "History" -> item { History(app, t) }
            else -> if (t.external != null) item { OnlineDetails(t) } else item {
                Rows(SongInfoRows.details(t))
                if (t.isLibrary) Muted(
                    if (app.inDecoy) "Details can't be changed in this mode."
                    else "Only whoever manages this library can change song details. Ask them, or sign in to the server as an admin.",
                    12.sp, Modifier.padding(top = 14.dp),
                )
            }
        }
        item { Spacer(Modifier.height(40.dp)) }
    }
}

@Composable
private fun History(app: AppState, t: Track) {
    if (app.inDecoy) return Muted("History isn't kept in this mode.", 14.sp, Modifier.padding(top = 10.dp))
    val key = app.trackKey(t)
    val plays = app.viewData.plays?.get(key) ?: 0
    val lists = app.viewData.playlists.filter { key in it.tracks }.map { it.name }
    Rows(
        listOf(
            "Plays" to plays.toString(),
            "Liked" to if (app.isLiked(t)) "Yes" else "No",
            "In playlists" to lists.joinToString(", ").ifEmpty { "None" },
        ),
    )
    Column(Modifier.padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Muted("Plays count on this device and on every device you sync with.", 12.sp)
    }
}
