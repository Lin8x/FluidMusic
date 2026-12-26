package org.fluidmusic.android.playback

import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import kotlinx.coroutines.runBlocking
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.PhoneDownloader
import org.fluidmusic.android.data.playProblem
import java.io.FileNotFoundException
import java.io.InterruptedIOException

// YouTube songs played without saving them. The sound has to be fetched
// before it can play, which takes longer than the player waits for an
// answer, so its loading thread waits here instead. A server fetches it
// itself (server listen.rs). With the library on this phone there's no
// server that can, so the phone's own downloader does.

/** Why an online song can't play. The player doesn't try again after a missing file, and this is one. */
class CantPlay(why: String) : FileNotFoundException(why)

private const val STREAM = "/api/discover/stream/"

/** The id of the online song at this address path, if it is one. */
fun onlineId(path: String?): String? = path?.substringAfter(STREAM, "")?.ifEmpty { null }

@OptIn(UnstableApi::class)
class OnlineSongs(private val state: AppState, private val phone: PhoneDownloader) : ResolvingDataSource.Resolver {
    override fun resolveDataSpec(spec: DataSpec): DataSpec {
        val id = onlineId(spec.uri.path)?.takeIf { it.startsWith("yt-") } ?: return spec
        if (state.conn?.local == true) {
            val file = try {
                runBlocking { phone.listen(id.removePrefix("yt-")) }
            } catch (e: InterruptedException) {
                throw InterruptedIOException() // The song was skipped.
            } catch (e: Exception) {
                throw CantPlay(e.message ?: "yt-dlp couldn't get it")
            }
            return spec.withUri(Uri.fromFile(file))
        }
        state.api?.whyNotPlaying(id)?.let { throw CantPlay(it) }
        return spec
    }

    companion object {
        /** What went wrong with online song [id], when it's known. */
        fun why(error: Throwable, id: String): String? =
            generateSequence(error) { it.cause }.take(8).firstNotNullOfOrNull { e ->
                when (e) {
                    is CantPlay -> e.message
                    is HttpDataSource.InvalidResponseCodeException -> playProblem(id, e.responseCode, e.responseBody.decodeToString())
                    else -> null
                }
            }
    }
}
