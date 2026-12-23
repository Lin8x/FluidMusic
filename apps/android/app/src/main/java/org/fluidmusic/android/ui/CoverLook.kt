package org.fluidmusic.android.ui

import android.content.Context
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.fluidmusic.android.data.CoverLook
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.coverLook
import org.fluidmusic.android.data.mainColors

/** Pixels on each side covers are shrunk to before looking at them. */
private const val SIDE = 48

/** Covers already read, by address. */
private val known = LruCache<String, List<String>>(100)

private suspend fun readCover(ctx: Context, url: String): List<String>? = withContext(Dispatchers.Default) {
    val req = ImageRequest.Builder(ctx).data(url).size(SIDE * 4).allowHardware(false).build()
    val image = (SingletonImageLoader.get(ctx).execute(req) as? SuccessResult)?.image ?: return@withContext null
    val small = image.toBitmap(SIDE, SIDE)
    val px = IntArray(SIDE * SIDE)
    small.getPixels(px, 0, SIDE, 0, 0, SIDE, SIDE)
    mainColors(px)
}

/**
 * The colours of this song's cover, fitted to the theme; null without a cover
 * (or until it's read). While the next song's cover is read, the last one's
 * colours stay, so they change once, not twice.
 */
@Composable
fun rememberCoverLook(t: Track?): CoverLook? {
    val ctx = LocalContext.current.applicationContext
    val pal = P.pal
    val url = t?.let { LocalApp.current.api?.coverFor(it) }
    var main by remember { mutableStateOf(url?.let { known.get(it) }) }
    LaunchedEffect(url) {
        main = url?.let { u -> known.get(u) ?: runCatching { readCover(ctx, u) }.getOrNull()?.also { known.put(u, it) } }
    }
    return remember(main, pal.light, pal.ink) { main?.let { coverLook(it, pal.light, pal.ink) } }
}
