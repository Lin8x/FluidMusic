package org.fluidmusic.android.ui

// "Add songs" on an artist's page. Two ways in, the same as the desktop app:
// - From your library: pick songs you already have and credit them to the
//   artist (their artist is set to the artist's name, like in Song info).
// - Find online: songs by the artist on free music sites, your plugins and
//   YouTube or SoundCloud that you don't have yet, to play or save.

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.ArtistDetail
import org.fluidmusic.android.data.EXTERNAL_NAMES
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.ExternalRequest
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.Within
import org.fluidmusic.android.data.alreadyHave
import org.fluidmusic.android.data.creditable
import org.fluidmusic.android.data.externalRequest
import org.fluidmusic.android.data.isBy
import org.fluidmusic.android.playback.Playback

@Composable
fun ArtistAddScreen(id: Long) {
    val app = LocalApp.current
    var d by remember(id) { mutableStateOf<ArtistDetail?>(null) }
    var version by remember(id) { mutableStateOf(0) }
    LaunchedEffect(id, version) {
        runCatching { app.api!!.artist(id) }.getOrNull()?.let { d = it }
    }
    val a = d ?: return Muted("Loading…", modifier = Modifier.padding(32.dp))
    val name = a.artist.name
    var online by remember(id) { mutableStateOf(false) }
    Page {
        item {
            T("Add songs to $name", 26.sp, FontWeight.ExtraBold)
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChipB("From your library", !online) { online = false }
                FilterChipB("Find online", online) { online = true }
            }
            Spacer(Modifier.height(12.dp))
        }
        if (online) findOnline(name, a.tracks) else fromLibrary(name) { version++ }
    }
}

/** Songs you have that aren't by the artist yet: pick some and credit them. */
private fun androidx.compose.foundation.lazy.LazyListScope.fromLibrary(name: String, changed: () -> Unit) {
    item {
        val app = LocalApp.current
        if (!canManage(app)) {
            Muted("Only whoever manages this library can change which artist a song is by. Ask them, or sign in to the server as an admin.")
            return@item
        }
        FromLibrary(name, changed)
    }
}

@Composable
private fun FromLibrary(name: String, changed: () -> Unit) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var words by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf(setOf<Long>()) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    val list = remember(app.visibleTracks, name, words) { creditable(app.visibleTracks, name, words) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Muted("Pick songs you already have. Each one's artist becomes $name, the same as changing it in Song info.")
        Field(words, { words = it }, "Find a song, artist or album")
        if (list.isEmpty()) Muted(if (words.isBlank()) "Every song in your library is already by $name." else "No songs match.")
        list.take(200).forEach { t ->
            val on = t.id in picked
            Row(
                Modifier.fillMaxWidth().tappable { picked = if (on) picked - t.id else picked + t.id }.padding(horizontal = 6.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier.size(22.dp)
                        .background(if (on) P.pal.accent.color() else Color.Transparent, RoundedCornerShape(6.dp))
                        .border(1.5.dp, if (on) P.pal.accent.color() else P.pal.ink2.color(), RoundedCornerShape(6.dp)),
                    contentAlignment = Alignment.Center,
                ) { if (on) T("✓", 13.sp, FontWeight.Bold, Color.White) }
                Spacer(Modifier.width(12.dp))
                TrackCover(t, 40.dp)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    T(t.displayTitle, 15.sp, FontWeight.SemiBold, maxLines = 1)
                    Muted(listOfNotNull(t.artist ?: "Unknown artist", t.album).joinToString(" · "), maxLines = 1)
                }
            }
        }
        if (list.size > 200) Muted("Showing 200 of ${list.size}. Type to narrow it down.")
        if (err.isNotEmpty()) T(err, 13.sp, color = Color(0xFFFF6961))
        Btn(
            when {
                busy -> "Saving…"
                picked.isEmpty() -> "Add to artist"
                else -> "Add ${picked.size} ${if (picked.size == 1) "song" else "songs"} to $name"
            },
            primary = true,
            enabled = picked.isNotEmpty() && !busy,
        ) {
            busy = true
            err = ""
            scope.launch {
                var done = 0
                try {
                    for (id in picked) {
                        app.api!!.editTags(id, buildJsonObject { put("artist", name) })
                        done++
                    }
                    app.showToast("$done ${if (done == 1) "song" else "songs"} now by $name")
                    picked = emptySet()
                } catch (e: Exception) {
                    err = (if (done > 0) "$done changed, then: " else "") + (e.message ?: "Couldn't save.")
                } finally {
                    if (done > 0) {
                        app.refreshLibrary().join()
                        changed()
                    }
                    busy = false
                }
            }
        }
    }
}

/** Songs by the artist on free music sites, your plugins, YouTube and SoundCloud that you don't have yet. */
private fun androidx.compose.foundation.lazy.LazyListScope.findOnline(name: String, owned: List<Track>) {
    item(key = "online-$name") { FindOnline(name, owned) }
}

/** Songs by an artist found online, and what went wrong looking for them. */
internal class FoundOnline(val free: List<Track>, val ext: List<ExternalHit>, val notes: List<String>)

/** Looks on free music sites (with [freeOn]), your plugins and the services in [req], leaving out songs you have. */
internal suspend fun findSongsOnline(app: AppState, name: String, owned: List<Track>, freeOn: Boolean, req: ExternalRequest?): FoundOnline {
    val api = app.api ?: return FoundOnline(emptyList(), emptyList(), emptyList())
    val disc = Playback.discovery
    val notes = mutableListOf<String>()
    val titles = owned.map { it.title }
    val mine = app.owned
    fun keep(title: String?, artist: String?, url: String? = null, ms: Long? = null) =
        isBy(name, artist, title) && !alreadyHave(titles, title) && mine.copyOf(url, title, artist, ms) == null
    return coroutineScope {
        val f1 = async {
            if (!freeOn) emptyList()
            else runCatching { disc!!.searchFree(name)?.map { it.toTrack() }.orEmpty() }
                .getOrElse { notes += "Free music sites couldn't be reached."; emptyList() }
        }
        val f2 = async {
            if (app.inDecoy) emptyList()
            else runCatching { api.pluginSearch(name).also { disc?.log(it.lookups) }.suggestions.map { it.toTrack() } }.getOrDefault(emptyList())
        }
        val f3 = async {
            if (req == null) emptyList()
            else runCatching {
                val r = api.externalSearch(req)
                disc?.log(r.lookups)
                r.sources.filter { it.error != null }.forEach { s -> notes += "${EXTERNAL_NAMES[s.service] ?: s.service} ${s.error}." }
                r.results
            }.getOrElse { notes += "YouTube, Spotify and SoundCloud couldn't be searched. Your server may need updating."; emptyList() }
        }
        val free = (f1.await() + f2.await()).filter { keep(it.title, it.artist, null, it.duration_ms) }.distinctBy { it.external?.id ?: it.id.toString() }
        FoundOnline(free, f3.await().filter { keep(it.title, it.artist, it.url, it.duration_ms) }, notes)
    }
}

@Composable
internal fun FindOnline(name: String, owned: List<Track>) {
    val app = LocalApp.current
    val disc = Playback.discovery
    var free by remember(name) { mutableStateOf<List<Track>?>(null) }
    var ext by remember(name) { mutableStateOf<List<ExternalHit>?>(null) }
    var notes by remember(name) { mutableStateOf(listOf<String>()) }
    val req = app.settings.externalRequest(name).takeIf { !app.inDecoy && app.api != null }
    val freeOn = disc != null && disc.searchAllowed
    LaunchedEffect(name, freeOn, req) {
        free = null
        ext = null
        notes = emptyList()
        val r = findSongsOnline(app, name, owned, freeOn, req)
        notes = r.notes
        free = r.free
        ext = r.ext
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        when {
            app.api == null -> Muted("Connect to your library first.")
            !freeOn && req == null -> {
                Muted("Turn on Free music, YouTube or SoundCloud in Settings › Sources to look for $name's songs online. Only the artist's name is sent.")
                Btn("Open Sources") { Nav.go(Route.Settings("Services")) }
            }
            else -> {
                Muted("Songs by $name that you don't have yet. Only the artist's name is sent." + if (disc?.canSave == true) "" else " Only whoever manages this library can save them into it.")
                notes.forEach { Muted(it, 13.sp) }
                val f = free
                val e = ext
                if (f == null || e == null) Muted("Looking for songs by $name…")
                else {
                    if (f.isEmpty() && e.isEmpty()) Muted("No songs by $name turned up that you don't already have. Try Search for more, where loose matches show too.")
                    f.indices.forEach { i -> FoundRow(f, i) }
                    e.forEach { h -> ExtRow(h) }
                }
                Spacer(Modifier.height(8.dp))
                Btn("Search for $name") { Nav.go(Route.Search(name, Within.Artists)) }
            }
        }
    }
}
