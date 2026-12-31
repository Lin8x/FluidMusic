package org.fluidmusic.android.ui

import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.fluidmusic.android.R
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.Finder
import org.fluidmusic.android.data.ImportResult
import org.fluidmusic.android.data.OnlineSong
import org.fluidmusic.android.data.Playlist
import org.fluidmusic.android.data.RISKS_VERSION
import org.fluidmusic.android.data.RisksAccepted
import org.fluidmusic.android.data.SecureBox
import org.fluidmusic.android.data.ServiceIds
import org.fluidmusic.android.data.addImport
import org.fluidmusic.android.data.changeSongs
import org.fluidmusic.android.data.externalRequest
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.data.importRequest
import org.fluidmusic.android.data.isLink
import org.fluidmusic.android.data.MissingSort
import org.fluidmusic.android.data.countOf
import org.fluidmusic.android.data.dropSongs
import org.fluidmusic.android.data.pauseFinding
import org.fluidmusic.android.data.dropSong
import org.fluidmusic.android.data.lookAgain
import org.fluidmusic.android.data.risksAccepted
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.rowsOf
import org.fluidmusic.android.data.settle
import org.fluidmusic.android.data.undoImport
import org.fluidmusic.android.data.usable
import org.fluidmusic.android.data.waiting
import org.fluidmusic.android.playback.Playback

// "Bring your music": where someone's music is now, then the two steps that
// bring it here. The first time, a short page says what they're accepting. The
// words and the order are the ones in the computer app (Bring.tsx).

private val FROM = listOf(
    Triple("spotify", R.string.bring_spotify, 0xFF1DB954),
    Triple("youtube", R.string.bring_youtube, 0xFFFF453A),
    Triple("soundcloud", R.string.bring_soundcloud, 0xFFFF7700),
    Triple("other", R.string.bring_other, 0xFF5E5CE6),
)

/** The server takes up to 64 MB. */
private const val MAX_BYTES = 60 * 1024 * 1024

@Composable
fun BringScreen(from: String?) {
    val app = LocalApp.current
    // What a file has in it, before it's brought over.
    var ready by remember(from) { mutableStateOf<ImportResult?>(null) }
    ready?.let { r ->
        return ChooseMusic(r, stringResource(FROM.first { it.first == from }.second), { ready = null }) { bring(app, it, null) }
    }
    Page {
        item {
            Column(Modifier.widthIn(max = 640.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                when {
                    app.inDecoy || app.active?.preview == true -> Muted(stringResource(R.string.bring_decoy))
                    !app.settings.risksAccepted -> Risks()
                    from == null -> Where()
                    else -> From(from) { ready = it }
                }
            }
        }
    }
}

/** Puts what was read into the profile and opens it. False when there's nothing in it. */
private fun bring(app: AppState, r: ImportResult, url: String?): Boolean {
    val before = app.data
    val got = addImport(before, r, app.serverKey, url, app.str(R.string.bring_likes)) { SecureBox.randomBytes(8).joinToString("") { "%02x".format(it) } }
    if (got.playlists == 0) return false
    app.update { got.data }
    app.showToast(app.str(R.string.bring_done, if (got.playlists == 1) "1 playlist" else "${got.playlists} playlists")) {
        app.update { undoImport(it, before, r.likes.isNotEmpty()) }
        Nav.tab(Route.Home)
    }
    // Back from the music goes to Home, not to these steps.
    Nav.tab(Route.Home)
    Nav.go(got.open?.let { Route.Playlist(it) } ?: Route.Library)
    return true
}

@Composable
private fun Title(id: Int) = T(stringResource(id), 28.sp, FontWeight.ExtraBold, modifier = Modifier.semantics { heading() })

@Composable
private fun Risks() {
    val app = LocalApp.current
    Title(R.string.bring_risk)
    listOf(R.string.bring_risk1, R.string.bring_risk2, R.string.bring_risk3).forEach { T(stringResource(it), 17.sp) }
    Spacer(Modifier.heightIn(min = 6.dp))
    BigButton(stringResource(R.string.bring_accept)) {
        app.updateSettings { it.copy(importAccepted = RisksAccepted(RISKS_VERSION, System.currentTimeMillis())) }
    }
    QuietLink(stringResource(R.string.bring_notNow)) { if (!Nav.back()) Nav.tab(Route.Home) }
}

@Composable
private fun Where() {
    Title(R.string.bring_page)
    Muted(stringResource(R.string.bring_where), 16.sp)
    if (LocalTv.current) Muted(stringResource(R.string.bring_tv), 16.sp)
    FROM.forEach { (id, name, color) ->
        val shape = RoundedCornerShape(16.dp)
        Row(
            Modifier.fillMaxWidth().tappable(shape) { Nav.go(Route.Bring(id)) }.background(P.pal.card.color(), shape).padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(40.dp).background(Color(color), CircleShape), contentAlignment = Alignment.Center) {
                if (id == "other") Icon(Icons.Filled.Add, null, tint = Color.White)
                else T(stringResource(name).take(1), 18.sp, FontWeight.Bold, Color.White)
            }
            Spacer(Modifier.width(14.dp))
            T(stringResource(name), 17.sp, FontWeight.SemiBold, modifier = Modifier.weight(1f))
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = P.pal.muted.color())
        }
    }
}

/** "Back", at the top of a page. */
@Composable
internal fun BackRow(onClick: () -> Unit) {
    Row(
        Modifier.tappable(RoundedCornerShape(18.dp)) { onClick() }.padding(end = 12.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, null, tint = P.pal.accentInk.color())
        T(stringResource(R.string.bring_back), 15.sp, FontWeight.SemiBold, P.pal.accentInk.color())
    }
}

/** A numbered step, with what to press under it. */
@Composable
internal fun Step(n: Int, text: String, action: (@Composable () -> Unit)? = null) = Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
    Box(Modifier.size(26.dp).background(P.pal.ctl.color(), CircleShape), contentAlignment = Alignment.Center) { T("$n", 13.sp, FontWeight.Bold) }
    Spacer(Modifier.width(12.dp))
    Column(Modifier.weight(1f).padding(top = 3.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        T(text, 15.sp)
        action?.invoke()
    }
}

/** A line that opens to show what's under it. */
@Composable
private fun More(title: String, body: @Composable () -> Unit) {
    var open by remember { mutableStateOf(false) }
    QuietLink(title) { open = !open }
    if (open) Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { body() }
}

/** The file someone picked: its name and what's in it. */
private suspend fun readFile(ctx: Context, uri: Uri): Pair<String, ByteArray> = withContext(Dispatchers.IO) {
    val cr = ctx.contentResolver
    val name = cr.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: "import"
    val out = java.io.ByteArrayOutputStream()
    (cr.openInputStream(uri) ?: error(ctx.getString(R.string.bring_unreadable))).use { input ->
        val buf = ByteArray(64 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            if (out.size() > MAX_BYTES) error(ctx.getString(R.string.bring_tooBig))
        }
    }
    name to out.toByteArray()
}

@Composable
private fun From(from: String, onFile: (ImportResult) -> Unit) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val tv = LocalTv.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    var link by remember { mutableStateOf("") }

    fun run(then: (ImportResult) -> Boolean, read: suspend () -> ImportResult) {
        if (busy) return
        busy = true
        err = ""
        scope.launch {
            try {
                if (!then(read())) err = app.str(R.string.bring_empty)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                err = e.message ?: app.str(R.string.bring_unreadable)
            } finally {
                busy = false
            }
        }
    }

    fun useLink(s: String) {
        val url = s.trim()
        link = url
        if (!isLink(url)) {
            if (url.isNotEmpty()) err = app.str(R.string.bring_notLink)
            return
        }
        run({ bring(app, it, url) }) { app.api!!.pluginImport(app.settings.importRequest(url)).also { Playback.discovery?.log(it.lookups) } }
    }

    fun paste() {
        val s = ctx.getSystemService(ClipboardManager::class.java)?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(ctx)?.toString().orEmpty()
        if (s.isBlank()) err = app.str(R.string.bring_noPaste) else useLink(s.take(600))
    }

    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) run({ r -> (countOf(r) > 0).also { if (it) onFile(r) } }) { readFile(ctx, uri).let { (name, bytes) -> app.api!!.importFile(name, bytes) } }
    }
    val file = @Composable {
        Btn(stringResource(R.string.bring_file), primary = true, enabled = !busy) {
            runCatching { pick.launch(arrayOf("*/*")) }.onFailure { err = app.str(R.string.bring_noPicker) }
        }
    }
    val site = @Composable { label: Int, url: String ->
        Btn(stringResource(label)) {
            runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }.onFailure { err = app.str(R.string.bring_noPicker) }
        }
    }
    val box = @Composable {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (tv) TvTextField(link, { link = it.trim().take(600) }, stringResource(R.string.bring_link))
            else Field(link, { link = it.trim().take(600) }, "https://", onDone = { useLink(link) })
            if (link.isEmpty() && !tv) Btn(stringResource(R.string.bring_paste), primary = true, enabled = !busy) { paste() }
            else Btn(stringResource(R.string.bring_go), primary = true, enabled = !busy && link.isNotEmpty()) { useLink(link) }
        }
    }
    val byLink = @Composable { name: String, note: Int ->
        Step(1, stringResource(R.string.bring_link1, name))
        Step(2, stringResource(R.string.bring_link2)) { box() }
        Muted(stringResource(note))
    }

    BackRow { if (!Nav.back()) Nav.tab(Route.Home) }
    Title(FROM.first { it.first == from }.second)
    Problem(err)
    if (busy) T(stringResource(R.string.bring_reading), 15.sp, FontWeight.SemiBold, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
    when (from) {
        "spotify" -> {
            T(stringResource(R.string.bring_all), 18.sp, FontWeight.Bold)
            Step(1, stringResource(R.string.bring_export1)) { site(R.string.bring_openExportify, "https://exportify.app/") }
            Step(2, stringResource(R.string.bring_export2)) { file() }
            Muted(stringResource(R.string.bring_exportNote))
            More(stringResource(R.string.bring_one)) { byLink("Spotify", R.string.bring_spotifyLink) }
        }
        "youtube" -> {
            byLink("YouTube Music", R.string.bring_youtubeLink)
            More(stringResource(R.string.bring_takeout)) {
                Step(1, stringResource(R.string.bring_takeout1)) { site(R.string.bring_openTakeout, "https://takeout.google.com/") }
                Step(2, stringResource(R.string.bring_export2)) { file() }
            }
        }
        "soundcloud" -> byLink("SoundCloud", R.string.bring_soundcloudLink)
        else -> {
            T(stringResource(R.string.bring_otherHow), 15.sp)
            box()
            file()
        }
    }
}

// ---------- on the playlist ----------

/** A playlist's songs: [mine] are yours, and the rest play from YouTube. */
internal fun playlistRows(app: AppState, p: Playlist, mine: List<Track>): List<org.fluidmusic.android.data.Row> {
    val byKey = mine.associateBy(app::trackKey)
    return rowsOf(p, byKey::get) { s, v -> youtubeTrack(ExternalHit(ServiceIds.YOUTUBE, v, s.title ?: "", s.artist, s.ms, url = s.url)) }
}

/** How finding its songs on YouTube goes. */
@Composable
internal fun ImportedSongs(p: Playlist) {
    val app = LocalApp.current
    val songs = p.online?.songs ?: return
    val left = songs.count { it.waiting }
    var again by remember(p.id) { mutableIntStateOf(0) }
    val youtube = app.settings.usable(ServiceIds.YOUTUBE)
    LaunchedEffect(p.id, again, left > 0, youtube, app.api, p.online.paused) { if (left > 0 && !p.online.paused) Finder.run(app, p.id) }
    val total = songs.size
    val paused = p.online.paused
    val stopped = !paused && Finder.stopped == p.id
    Column(Modifier.fillMaxWidth().padding(bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (left > 0) {
            Muted(
                when {
                    !youtube -> stringResource(R.string.bring_ytOff)
                    stopped -> stringResource(R.string.bring_stopped, songCount(left))
                    else -> stringResource(if (paused) R.string.bring_paused else R.string.bring_finding, "${total - left}", "$total")
                },
            )
            if (youtube) {
                ProgressLine((total - left) / total.toFloat())
                val off = paused || stopped
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Btn(stringResource(if (stopped) R.string.bring_again else if (paused) R.string.bring_continue else R.string.bring_stop), primary = off) {
                        if (stopped) again++ else app.pauseFinding(p.id, !paused)
                    }
                    if (off) Btn(stringResource(R.string.bring_cancelRest), danger = true) {
                        val rest = songs.filter { it.waiting }
                        app.showToast(app.str(R.string.bring_canceled, songCount(rest.size)), app.dropSongs(p.id, rest))
                    }
                }
            }
        }
    }
}

/** What the list of songs that weren't found is searched for and sorted by. */
class MissingState {
    var words by mutableStateOf("")
    var sort by mutableStateOf(MissingSort.Playlist)
}

/** Every song that wasn't found, as rows of the page: [shown] is what the search and the order leave of [total]. */
internal fun LazyListScope.missingSongs(id: String, s: MissingState, total: Int, shown: List<OnlineSong>, onPick: (OnlineSong) -> Unit) {
    item(key = "missing-tools") {
        val app = LocalApp.current
        Column(Modifier.fillMaxWidth().padding(bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Muted(stringResource(R.string.bring_missingSub))
            if (LocalTv.current) TvTextField(s.words, { s.words = it }, stringResource(R.string.bring_missingFind))
            else Field(s.words, { s.words = it }, stringResource(R.string.bring_missingFind))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                MissingSort.entries.forEach { x -> FilterChipB(x.label, s.sort == x) { s.sort = x } }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (app.settings.usable(ServiceIds.YOUTUBE)) Btn(stringResource(R.string.bring_missingAgain), primary = true) {
                    app.changeSongs(id, ::lookAgain)
                    app.pauseFinding(id, false)
                }
                if (shown.isNotEmpty()) Btn(if (s.words.isBlank()) stringResource(R.string.bring_removeAll) else stringResource(R.string.bring_removeSome, "${shown.size}"), danger = true) {
                    val undo = app.dropSongs(id, shown)
                    s.words = ""
                    app.showToast("Removed ${songCount(shown.size)}", undo)
                }
            }
            if (s.words.isNotBlank()) Muted("${shown.size} of ${songCount(total)}")
        }
    }
    itemsIndexed(shown) { i, x ->
        val app = LocalApp.current
        val name = x.title?.ifEmpty { null } ?: stringResource(R.string.bring_noName)
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Muted("${i + 1}", modifier = Modifier.widthIn(min = 32.dp))
            Column(Modifier.weight(1f)) {
                T(name, 15.sp, FontWeight.SemiBold, maxLines = 1)
                x.artist?.let { Muted(it, maxLines = 1) }
            }
            Spacer(Modifier.width(10.dp))
            Btn(stringResource(R.string.bring_find)) { onPick(x) }
            IconButton(onClick = { app.showToast("Removed $name", app.dropSong(id, x)) }) {
                Icon(Icons.Filled.Close, "Remove $name", tint = P.pal.muted.color())
            }
        }
    }
}

/** Looks for a song on YouTube and puts the chosen one in its place. */
@Composable
internal fun PickSong(id: String, song: OnlineSong, onClose: () -> Unit) {
    val app = LocalApp.current
    var q by remember(song) { mutableStateOf(listOfNotNull(song.artist, song.title).joinToString(" ")) }
    var go by remember(song) { mutableIntStateOf(0) }
    var hits by remember(song) { mutableStateOf<List<ExternalHit>?>(null) }
    var err by remember(song) { mutableStateOf("") }
    LaunchedEffect(song, go) {
        err = ""
        hits = null
        val r = app.settings.externalRequest(q, 12, setOf(ServiceIds.YOUTUBE))
        if (r == null) err = app.str(R.string.bring_ytOff)
        else try {
            hits = app.api!!.externalSearch(r).also { Playback.discovery?.log(it.lookups) }.results
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            err = e.message ?: app.str(R.string.bring_unreadable)
        }
    }
    Sheet(stringResource(R.string.bring_pick), onClose, no = stringResource(R.string.btn_cancel) to onClose) {
        if (LocalTv.current) TvTextField(q, { q = it }, stringResource(R.string.bring_pick), onDone = { go++ })
        else Field(q, { q = it }, stringResource(R.string.bring_pick), onDone = { go++ })
        Btn(stringResource(R.string.bring_pickGo)) { go++ }
        Problem(err)
        if (hits?.isEmpty() == true) Muted(stringResource(R.string.bring_pickNone))
        hits?.forEach { h ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(Modifier.weight(1f)) {
                    T(h.title, 14.sp, FontWeight.SemiBold, maxLines = 2)
                    Muted(listOfNotNull(h.artist, h.duration_ms?.let { formatTime(it / 1000) }).joinToString(" · "), 12.sp, maxLines = 1)
                }
                Btn(stringResource(R.string.bring_use)) {
                    app.changeSongs(id) { s -> if (s.key == null && s.url == song.url) settle(s.copy(ms = null), h) else s }
                    onClose()
                }
            }
        }
    }
}
