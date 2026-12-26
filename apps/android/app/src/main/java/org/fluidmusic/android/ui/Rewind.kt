package org.fluidmusic.android.ui

import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.CoverVersions
import org.fluidmusic.android.data.HistoryEntry
import org.fluidmusic.android.data.Rewind
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.buildRewind
import org.fluidmusic.android.data.json
import org.fluidmusic.android.data.rewindYears
import org.fluidmusic.android.playback.Playback
import java.text.NumberFormat

// Rewind: the card on Home, and the show. The show is the same page as on the
// desktop and the web (apps/rewind/rewind.html, made from apps/desktop/src/rewind),
// opened over everything else. It gets your history and songs from here, plays
// clips from your own server, and nothing it's given leaves the phone.

/** Opens the Rewind show over everything else. */
object RewindUi {
    var open by mutableStateOf(false)
}

private val Ink = Color(0xFF17120E)
private val Cream = Color(0xFFFFF1D6)
private val Tape = listOf(Color(0xFFFF4B1F), Color(0xFFFFCB2E), Color(0xFFFF9BD2), Color(0xFF8FCBFF), Color(0xFFC6F62E), Cream)

private fun plural(x: Int, word: String) = "${NumberFormat.getIntegerInstance().format(x)} $word${if (x == 1) "" else "s"}"

/** The year's Rewind, or null with no history (and always in decoy mode). */
@Composable
fun rememberRewind(year: Int? = null): Rewind? {
    val app = LocalApp.current
    val history = app.viewData.history ?: emptyList()
    val tracks = app.visibleTracks
    if (app.inDecoy) return null
    return remember(history, tracks, year) {
        val y = year ?: rewindYears(history).firstOrNull() ?: return@remember null
        val genres = tracks.associate { it.id to it.genre }
        val artists = tracks.associate { t -> t.id to t.artists.orEmpty().map { it.name } }
        buildRewind(history, y, { genres[it] }, artistsOf = { artists[it].orEmpty() })
    }
}

/** "Your year in music" on Home. */
@Composable
fun RewindCard() {
    val r = rememberRewind() ?: return
    if (r.plays == 0) return
    val top = r.topSongs.firstOrNull()
    val times = top?.plays?.let { if (it == 1) "once" else plural(it, "time") } ?: ""
    val minutes = if (r.minutes == 0) "Under a minute" else plural(r.minutes, "minute")
    Column(
        Modifier.fillMaxWidth().padding(top = 18.dp).clip(RoundedCornerShape(12.dp)).background(Ink).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        T("Your ${r.year}, played back", 30.sp, FontWeight.Black, Cream)
        T("$minutes, ${plural(r.artists, "artist")} and one song you played $times: ${top?.title ?: ""}.", 14.sp, color = Cream)
        Spacer(Modifier.height(4.dp))
        Row(
            Modifier.background(Cream).tappable(RoundedCornerShape(0.dp)) { RewindUi.open = true }.padding(horizontal = 18.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Filled.PlayArrow, null, tint = Ink, modifier = Modifier.size(18.dp))
            T("Play my Rewind", 14.sp, FontWeight.Bold, Ink)
        }
        Reels(Modifier.padding(top = 14.dp).widthIn(max = 320.dp).fillMaxWidth().aspectRatio(2f).align(Alignment.CenterHorizontally))
    }
}

/** Tape wound round two reels, which wind on for a moment when they come into view. */
@Composable
private fun Reels(modifier: Modifier) {
    val turn = remember { Animatable(0f) }
    val moves = motionAllowed()
    LaunchedEffect(moves) {
        if (moves) turn.animateTo(-540f, tween(2600, easing = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)))
    }
    Canvas(modifier) {
        val band = size.height / 2 * 0.115f
        Tape.reversed().forEachIndexed { i, c ->
            val d = i * band
            drawRoundRect(c, Offset(d, d), Size(size.width - 2 * d, size.height - 2 * d), CornerRadius(size.height / 2 - d))
        }
        val d = Tape.size * band
        drawRoundRect(Ink, Offset(d, d), Size(size.width - 2 * d, size.height - 2 * d), CornerRadius(size.height / 2 - d))
        val r = size.height / 2 - d
        reel(Offset(size.height / 2, size.height / 2), r * 0.86f, turn.value)
        reel(Offset(size.width - size.height / 2, size.height / 2), r * 0.86f, turn.value)
    }
}

private fun DrawScope.reel(at: Offset, r: Float, turn: Float) {
    drawCircle(Cream, r, at)
    drawCircle(Ink, r * 0.33f, at)
    for (k in 0 until 6) rotate(turn + k * 60f, at) {
        drawRect(Ink, Offset(at.x - r * 0.11f, at.y - r * 1.04f), Size(r * 0.22f, r * 0.48f))
    }
}

/** What the page is given (phone.tsx, `Given`). */
@Serializable
private data class RewindGiven(
    val history: List<HistoryEntry>,
    val tracks: List<Track>,
    val url: String,
    val token: String,
    val covers: Map<Long, Long>,
    val files: Map<Long, String>,
    val transcoding: Boolean,
    val format: String,
    val normalize: Boolean,
    val calm: Boolean,
    val lyricsOnline: Boolean,
    val playlists: List<String>,
)

/** What the page says back (phone.tsx, `Message`). */
@Serializable
private data class RewindSays(val `do`: String, val name: String = "", val ids: List<Long> = emptyList(), val data: String = "")

/** Hears the page. Called on a thread of the WebView's own. */
private class RewindBridge(private val heard: (RewindSays) -> Unit) {
    @JavascriptInterface
    fun tell(message: String) {
        runCatching { json.decodeFromString(RewindSays.serializer(), message) }.getOrNull()?.let(heard)
    }
}

/** Where the page fetches songs kept on this phone. It never reaches the network. */
private const val KEPT = "/rewind-kept/"

private fun given(app: AppState, url: String, token: String, still: Boolean): RewindGiven {
    val tracks = app.visibleTracks
    val s = app.settings
    return RewindGiven(
        history = app.viewData.history.orEmpty(),
        tracks = tracks,
        url = url,
        token = token,
        covers = tracks.mapNotNull { t -> CoverVersions.of(t.id)?.let { t.id to it } }.toMap(),
        files = tracks.filter { app.downloads.has(app.downloadServer, it) }.associate { it.id to "$url$KEPT${it.id}" },
        transcoding = app.health?.transcoding == true,
        format = "opus",
        normalize = s.normalize,
        calm = still,
        lyricsOnline = s.lyricsOnline,
        playlists = app.viewData.playlists.map { it.name },
    )
}

@Composable
fun RewindHost() {
    if (!RewindUi.open) return
    val app = LocalApp.current
    val api = app.api
    if (app.inDecoy || api == null || app.viewData.history.isNullOrEmpty()) {
        LaunchedEffect(Unit) { RewindUi.open = false }
        return
    }
    // Your own music waits while the show plays, and carries on after.
    DisposableEffect(Unit) {
        val was = Playback.playing
        if (was) Playback.toggle()
        onDispose { if (was && !Playback.playing) Playback.toggle() }
    }
    val ctx = LocalContext.current
    val still = !motionAllowed()
    val url = remember { api.conn.url.trimEnd('/') }
    // Put together once, so a sync in the middle of the show doesn't start it over.
    val parts = remember { given(app, url, api.conn.token, still) }
    val page by produceState<String?>(null) {
        value = withContext(Dispatchers.Default) {
            // No "<" in the data, so nothing in a song's name can end the script it's in.
            val data = json.encodeToString(RewindGiven.serializer(), parts).replace("<", "\\u003c")
            ctx.assets.open("rewind.html").use { it.readBytes().decodeToString() }.replace("\"__REWIND__\"", data)
        }
    }
    Dialog(onDismissRequest = { RewindUi.open = false }, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val view = LocalView.current
        LaunchedEffect(view) {
            val window = (view.parent as? DialogWindowProvider)?.window ?: return@LaunchedEffect
            WindowCompat.getInsetsController(window, window.decorView).run {
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsetsCompat.Type.systemBars())
            }
        }
        Box(Modifier.fillMaxSize().background(Ink)) {
            page?.let { RewindPage(it, url) }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun RewindPage(page: String, url: String) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var web by remember { mutableStateOf<WebView?>(null) }
    var unsaved by remember { mutableStateOf<ByteArray?>(null) }
    fun saved(ok: Boolean) {
        web?.evaluateJavascript("REWIND_REPLY('image', $ok)", null)
    }
    // Android 9 can't add to the gallery without another permission, so there you choose where it goes.
    val choose = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("image/png")) { to ->
        val png = unsaved
        unsaved = null
        val c = web?.context
        if (to == null || png == null || c == null) saved(false)
        else scope.launch { saved(withContext(Dispatchers.IO) { writeTo(c, to, png) }) }
    }
    fun heard(m: RewindSays, ctx: Context) {
        when (m.`do`) {
            "close" -> RewindUi.open = false
            "playlist" -> {
                val byId = app.visibleTracks.associateBy { it.id }
                app.createPlaylist(m.name, m.ids.mapNotNull { byId[it] })
            }
            "image" -> scope.launch {
                val png = withContext(Dispatchers.Default) { runCatching { Base64.decode(m.data, Base64.DEFAULT) }.getOrNull() }
                when {
                    png == null -> saved(false)
                    Build.VERSION.SDK_INT >= 29 -> saved(withContext(Dispatchers.IO) { addToGallery(ctx, m.name, png) })
                    else -> {
                        unsaved = png
                        if (runCatching { choose.launch(m.name) }.isFailure) saved(false)
                    }
                }
            }
        }
    }
    AndroidView(
        factory = { c ->
            WebView(c).apply {
                settings.javaScriptEnabled = true
                settings.mediaPlaybackRequiresUserGesture = false
                setBackgroundColor(android.graphics.Color.rgb(0x17, 0x12, 0x0E))
                overScrollMode = android.view.View.OVER_SCROLL_NEVER
                webChromeClient = WebChromeClient()
                webViewClient = object : WebViewClient() {
                    // The show has no links; nothing else opens in here.
                    override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest) = true

                    override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? {
                        val id = req.url.toString().takeIf { it.startsWith(url + KEPT) }?.removePrefix(url + KEPT)?.toLongOrNull() ?: return null
                        val file = app.visibleTracks.find { it.id == id }?.let { app.downloads.file(app.downloadServer, it) }
                        val sound = file?.let { runCatching { it.inputStream() }.getOrNull() }
                            ?: return WebResourceResponse("text/plain", null, 404, "Not Found", emptyMap(), "".byteInputStream())
                        return WebResourceResponse("application/octet-stream", null, sound)
                    }
                }
                addJavascriptInterface(RewindBridge { m -> post { heard(m, c) } }, "FluidRewind")
                loadDataWithBaseURL("$url/", page, "text/html", "utf-8", null)
                web = this
                // For remotes and keyboards.
                isFocusableInTouchMode = true
                requestFocus()
            }
        },
        modifier = Modifier.fillMaxSize(),
        onRelease = {
            web = null
            it.destroy()
        },
    )
}

private fun writeTo(ctx: Context, to: Uri, png: ByteArray): Boolean = runCatching {
    ctx.contentResolver.openOutputStream(to)!!.use { it.write(png) }
}.isSuccess

/** Adds the picture to Pictures/FluidMusic. */
private fun addToGallery(ctx: Context, name: String, png: ByteArray): Boolean {
    if (Build.VERSION.SDK_INT < 29) return false
    val about = ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, name)
        put(MediaStore.Images.Media.MIME_TYPE, "image/png")
        put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/FluidMusic")
    }
    val to = runCatching { ctx.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, about) }.getOrNull() ?: return false
    if (writeTo(ctx, to, png)) return true
    runCatching { ctx.contentResolver.delete(to, null, null) }
    return false
}
