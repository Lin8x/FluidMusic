package org.fluidmusic.android.playback

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.media.MediaRouter2
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.Track

/**
 * The player: one ExoPlayer shared by the UI and [PlaybackService] (which
 * gives it a media session, notification and lock-screen controls).
 */
object Playback {
    lateinit var player: ExoPlayer
        private set
    private lateinit var state: AppState
    private var controller: MediaController? = null

    var queue by mutableStateOf<List<Track>>(emptyList())
        private set
    var index by mutableStateOf(-1)
        private set
    var playing by mutableStateOf(false)
        private set
    var buffering by mutableStateOf(false)
        private set
    var shuffle by mutableStateOf(false)
        private set
    var repeat by mutableStateOf(Player.REPEAT_MODE_OFF)
        private set

    val current: Track? get() = queue.getOrNull(index)

    private val fallbackTried = mutableSetOf<Long>()

    fun init(ctx: Context, s: AppState) {
        if (::player.isInitialized) return
        state = s
        player = ExoPlayer.Builder(ctx.applicationContext)
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
                true, // handle audio focus
            )
            .setHandleAudioBecomingNoisy(true) // pause when headphones are unplugged
            .build()
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                playing = isPlaying
            }

            override fun onPlaybackStateChanged(st: Int) {
                buffering = st == Player.STATE_BUFFERING
            }

            override fun onMediaItemTransition(item: MediaItem?, reason: Int) {
                index = player.currentMediaItemIndex
                current?.let { discovery?.recordPlay(it) }
                remote?.report()
            }

            override fun onShuffleModeEnabledChanged(on: Boolean) {
                shuffle = on
            }

            override fun onRepeatModeChanged(mode: Int) {
                repeat = mode
            }

            override fun onPlayerError(error: PlaybackException) {
                // This device can't play the original format: ask the server for a transcode, once.
                val t = current ?: return
                val api = state.api ?: return
                if (t.external == null && state.health?.transcoding == true && fallbackTried.add(t.id)) {
                    val at = player.currentPosition
                    player.replaceMediaItem(index, item(t, api.streamUrl(t.id, "High", true)))
                    player.prepare()
                    player.seekTo(index, at)
                    player.play()
                } else {
                    state.showToast("Can't play ${t.displayTitle}")
                }
            }
        })
        // Connecting a controller starts the session service (notification, lock screen).
        val token = SessionToken(ctx, ComponentName(ctx, PlaybackService::class.java))
        val f = MediaController.Builder(ctx, token).buildAsync()
        f.addListener({ controller = runCatching { f.get() }.getOrNull() }, ctx.mainExecutor)
    }

    /** Set by the app: routes controls to another device during "Play on". */
    var remote: org.fluidmusic.android.data.Remote? = null
    var discovery: org.fluidmusic.android.data.Discovery? = null

    private fun urlFor(t: Track): String? {
        val api = state.api ?: return null
        t.external?.let { return api.externalStreamUrl(it) }
        return api.streamUrl(t.id, state.settings.streamQ, state.health?.transcoding == true)
    }

    private fun item(t: Track, url: String): MediaItem {
        val api = state.api
        val meta = MediaMetadata.Builder()
            .setTitle(t.displayTitle)
            .setArtist(t.displayArtist)
            .setAlbumTitle(t.album)
            .apply {
                val art = if (t.external != null) api?.externalCoverUrl(t.external) else api?.coverUrl(t.id)
                if (art != null) setArtworkUri(Uri.parse(art))
            }
            .build()
        return MediaItem.Builder().setMediaId(t.id.toString()).setUri(url).setMediaMetadata(meta).build()
    }

    /** `external` is true for commands from another device (never re-routed). */
    fun playTracks(list: List<Track>, start: Int = 0, external: Boolean = false) {
        if (list.isEmpty()) return
        remote?.takeIf { !external && it.target != null }?.let { return it.load(list, start) }
        queue = list
        fallbackTried.clear()
        player.setMediaItems(list.mapNotNull { t -> urlFor(t)?.let { item(t, it) } }, start.coerceIn(0, list.lastIndex), 0)
        player.prepare()
        player.play()
        index = start
    }

    fun shufflePlay(list: List<Track>) {
        if (list.isEmpty()) return
        player.shuffleModeEnabled = true
        playTracks(list, list.indices.random())
    }

    private fun remoteTarget() = remote?.takeIf { it.target != null }

    fun toggle() {
        remoteTarget()?.let { r -> return r.command(if (r.targetState?.playing == true) "pause" else "play") }
        if (player.isPlaying) player.pause() else player.play()
    }

    fun next(external: Boolean = false) {
        if (!external) remoteTarget()?.let { return it.command("next") }
        player.seekToNextMediaItem()
    }

    fun previous(external: Boolean = false) {
        if (!external) remoteTarget()?.let { return it.command("previous") }
        player.seekToPrevious()
    }

    fun seek(ms: Long, external: Boolean = false) {
        if (!external) remoteTarget()?.let {
            return it.send(kotlinx.serialization.json.buildJsonObject {
                put("action", kotlinx.serialization.json.JsonPrimitive("seek"))
                put("position_ms", kotlinx.serialization.json.JsonPrimitive(ms))
            })
        }
        player.seekTo(ms)
    }
    fun toggleShuffle() {
        player.shuffleModeEnabled = !player.shuffleModeEnabled
    }

    fun cycleRepeat() {
        player.repeatMode = when (player.repeatMode) {
            Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
            Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
    }

    fun playNext(t: Track) {
        if (queue.isEmpty()) return playTracks(listOf(t))
        val url = urlFor(t) ?: return
        val at = (player.currentMediaItemIndex + 1).coerceAtMost(queue.size)
        player.addMediaItem(at, item(t, url))
        queue = queue.toMutableList().apply { add(at, t) }
        state.showToast("${t.displayTitle} plays next")
    }

    fun addToQueue(t: Track) {
        if (queue.isEmpty()) return playTracks(listOf(t))
        val url = urlFor(t) ?: return
        player.addMediaItem(item(t, url))
        queue = queue + t
        state.showToast("Added ${t.displayTitle} to the queue")
    }

    fun jumpTo(i: Int) {
        player.seekTo(i, 0)
        player.play()
    }

    /** In decoy mode, songs outside the decoy leave the queue (and stop if playing). */
    fun restrictTo(visible: (Track) -> Boolean) {
        if (queue.all(visible)) return
        val cur = current
        if (cur != null && !visible(cur)) {
            player.stop()
            player.clearMediaItems()
            queue = emptyList()
            index = -1
            return
        }
        for (i in queue.indices.reversed()) if (!visible(queue[i])) player.removeMediaItem(i)
        queue = queue.filter(visible)
        index = player.currentMediaItemIndex
    }

    /**
     * Opens Android's output switcher (speaker, wired, Bluetooth, Cast and
     * other routes the system knows). Falls back to Bluetooth settings.
     */
    fun openOutputSwitcher(ctx: Context) {
        if (Build.VERSION.SDK_INT >= 34 && runCatching { MediaRouter2.getInstance(ctx).showSystemOutputSwitcher() }.getOrDefault(false)) return
        val intents = listOf(
            Intent("com.android.settings.panel.action.MEDIA_OUTPUT").putExtra("com.android.settings.panel.extra.PACKAGE_NAME", ctx.packageName),
            Intent(Settings.ACTION_BLUETOOTH_SETTINGS),
        )
        for (i in intents) {
            if (runCatching { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
        }
    }

    @Suppress("unused")
    private fun keepController() = controller
}
