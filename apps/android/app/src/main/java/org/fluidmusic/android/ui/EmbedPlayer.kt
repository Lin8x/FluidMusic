package org.fluidmusic.android.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import org.fluidmusic.android.data.nameParts
import org.fluidmusic.android.data.EXTERNAL_NAMES
import org.fluidmusic.android.data.ExternalHit
import org.fluidmusic.android.data.copyQuery
import org.fluidmusic.android.playback.Playback

// YouTube, Spotify and SoundCloud results play right here. Nothing is
// downloaded or saved. YouTube videos stream through your server (yt-dlp
// finds the stream, server watch.rs) into a plain video player; YouTube's own
// embedded player is only offered when that fails, since it often refuses to
// play inside apps (its error 153).

object Embed {
    var open by mutableStateOf<ExternalHit?>(null)

    fun play(h: ExternalHit) {
        // YouTube plays in FluidMusic's own player, from a temporary download on
        // your server (server listen.rs); nothing is kept in your library.
        if (h.service == "youtube") return Playback.playTracks(listOf(youtubeTrack(h)))
        if (Playback.playing) Playback.toggle()
        open = h
    }
}

private sealed interface Watch {
    data object Loading : Watch
    data class Stream(val url: String, val video: Boolean) : Watch
    data class Failed(val why: String) : Watch
    data object Embed : Watch
}

private fun esc(s: String) = s.replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;")

/** A plain video player for a stream from your server, on your server's own address. */
private fun videoHtml(src: String, poster: String?): String =
    """<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;background:#000}video{width:100%;height:100%;object-fit:contain;background:#000}</style></head>
<body><video src="${esc(src)}" ${poster?.let { "poster=\"${esc(it)}\"" } ?: ""} controls autoplay playsinline></video></body></html>"""

/** A YouTube result as a song for the player (id `yt-<video>` on the server). */
fun youtubeTrack(h: ExternalHit): org.fluidmusic.android.data.Track =
    org.fluidmusic.android.data.Suggestion(
        id = "yt-${h.id}", title = h.title, artist = h.artist ?: "YouTube", source = "YouTube", license = "Not saved",
        duration_ms = h.duration_ms ?: 0, page = h.url, because = "From YouTube", has_cover = true,
    ).toTrack()

/** Only the service's own player and its media hosts load inside the frame; links open outside. */
private fun embedHtml(src: String): String {
    val safe = src.replace("&", "&amp;").replace("\"", "&quot;")
    return """<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%}</style></head>
<body><iframe src="$safe" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></body></html>"""
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun EmbedHost() {
    val h = Embed.open ?: return
    val ctx = LocalContext.current
    val src = h.embed ?: return
    val name = EXTERNAL_NAMES[h.service] ?: h.service
    var web by remember { mutableStateOf<WebView?>(null) }
    DisposableEffect(h.id) { onDispose { web?.destroy(); web = null } }
    val api = LocalApp.current.api
    var tries by remember(h.id) { mutableStateOf(0) }
    var watch by remember(h.id) { mutableStateOf<Watch>(if (h.service == "youtube" && api != null) Watch.Loading else Watch.Embed) }
    LaunchedEffect(h.id, tries) {
        if (h.service != "youtube" || api == null) return@LaunchedEffect
        watch = Watch.Loading
        watch = runCatching { api.watchYoutube(h.id) }.fold(
            { Watch.Stream(api.watchStreamUrl(it.id), it.video) },
            { Watch.Failed(it.message?.trimEnd('.') ?: "your server couldn't reach YouTube") },
        )
    }
    val poster = h.image?.let { api?.mediaImageUrl(it) }
    Dialog(onDismissRequest = { Embed.open = null }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(
            Modifier.widthIn(max = 720.dp).fillMaxWidth().padding(16.dp).clip(RoundedCornerShape(18.dp)).background(P.pal.card.color()).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            T(h.title, 17.sp, FontWeight.Bold, maxLines = 2)
            ArtistLine(nameParts(h.artist, LocalApp.current.knownArtists), if (h.artist == null) name else " · $name", onOpen = { Embed.open = null })
            val tall = h.service == "soundcloud"
            Box(Modifier.fillMaxWidth().then(if (tall) Modifier.height(170.dp) else Modifier.aspectRatio(16f / 9f)).clip(RoundedCornerShape(10.dp)).background(androidx.compose.ui.graphics.Color.Black)) {
                when (val w = watch) {
                    Watch.Loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        MediaArt(h.image, h.title, null, 0.dp)
                        Muted("Getting it from $name, this takes a few seconds…", 12.sp, modifier = Modifier.padding(10.dp).background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.6f), RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp).align(Alignment.BottomStart))
                    }
                    is Watch.Failed -> Column(
                        Modifier.fillMaxSize().padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        T("Can't play this here: ${w.why}.", 13.sp, color = androidx.compose.ui.graphics.Color.White, align = TextAlign.Center)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Btn("Try again", primary = true) { tries++ }
                            Btn("Use YouTube's player") { watch = Watch.Embed }
                        }
                    }
                    else -> androidx.compose.runtime.key(w) {
                    AndroidView(factory = { c ->
                        WebView(c).apply {
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            settings.mediaPlaybackRequiresUserGesture = false
                            webChromeClient = WebChromeClient()
                            webViewClient = object : WebViewClient() {
                                // A tap on a link inside the player opens the service's app or the browser.
                                override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                                    if (!req.isForMainFrame) return false
                                    runCatching { c.startActivity(Intent(Intent.ACTION_VIEW, req.url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                                    return true
                                }
                            }
                            if (w is Watch.Stream && api != null) loadDataWithBaseURL(api.conn.url.trimEnd('/') + "/", videoHtml(w.url, poster), "text/html", "utf-8", null)
                            else loadDataWithBaseURL("https://io.github.lin8x.fluidmusic/", embedHtml(src), "text/html", "utf-8", null)
                            web = this
                        }
                    }, modifier = Modifier.matchParentSize(), onRelease = { it.destroy() })
                    }
                }
            }
            if (h.service == "spotify") Muted("Spotify plays a short preview here unless you're signed in to Spotify in this phone's browser.", 12.sp)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Btn("Find a copy") {
                    Embed.open = null
                    Nav.go(Route.Search(h.copyQuery()))
                }
                Btn("Open in $name") { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(h.url))) } }
                Btn("Close", primary = true) { Embed.open = null }
            }
        }
    }
}
