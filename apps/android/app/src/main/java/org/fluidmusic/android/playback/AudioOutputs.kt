package org.fluidmusic.android.playback

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioRouting
import android.media.AudioTrack
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioOutput
import androidx.media3.exoplayer.audio.AudioOutputProvider
import androidx.media3.exoplayer.audio.AudioTrackAudioOutput
import androidx.media3.exoplayer.audio.AudioTrackAudioOutputProvider
import androidx.media3.exoplayer.audio.ForwardingAudioOutputProvider
import org.fluidmusic.android.data.Output
import org.fluidmusic.android.data.keepsPick
import org.fluidmusic.android.data.likelyOutput
import org.fluidmusic.android.data.outputOf

/**
 * This device's own outputs: its speaker, earpiece, and whatever is plugged in
 * or connected over Bluetooth. Shows where the music really comes out and
 * moves it. Used on the main thread.
 */
object AudioOutputs {
    /** Everything music can play on right now. */
    var all by mutableStateOf<List<Output>>(emptyList())
        private set

    /** Where it plays, or would play. */
    var current by mutableStateOf<Output?>(null)
        private set

    private lateinit var audio: AudioManager
    private lateinit var player: ExoPlayer
    private val main = Handler(Looper.getMainLooper())
    private var devices: List<Pair<Output, AudioDeviceInfo>> = emptyList()
    /** The output you picked, when it isn't the one Android would use by itself. */
    private var picked: Output? = null
    /** The player's sound track, which knows where it's really playing. */
    private var track: AudioTrack? = null

    fun init(ctx: Context, p: ExoPlayer) {
        audio = ctx.getSystemService(AudioManager::class.java)
        player = p
        refresh()
        audio.registerAudioDeviceCallback(object : AudioDeviceCallback() {
            override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>?) = refresh()
            override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>?) = refresh()
        }, main)
    }

    private fun outputOf(d: AudioDeviceInfo): Output? = outputOf(d.type, d.productName?.toString(), Build.MODEL)

    private fun refresh() {
        val before = all
        devices = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
            .mapNotNull { d -> outputOf(d)?.let { it to d } }
            .distinctBy { it.first }
            .sortedBy { it.first.kind }
        all = devices.map { it.first }
        if (picked?.let { keepsPick(it, before, all) } == false) follow()
        update()
    }

    /** Works out [current] again: after a change of output, and when playing starts. */
    fun update() {
        val real = if (player.isPlaying) routed() else null
        current = real ?: picked ?: usual()
    }

    private fun routed(): Output? = runCatching { track?.routedDevice }.getOrNull()?.let { outputOf(it) }?.takeIf { it in all }

    /** Where Android sends music when nothing is picked. */
    private fun usual(): Output? {
        if (Build.VERSION.SDK_INT >= 33) {
            val music = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
            runCatching { audio.getAudioDevicesForAttributes(music) }.getOrNull()
                ?.firstNotNullOfOrNull { d -> outputOf(d)?.takeIf { it in all } }
                ?.let { return it }
        }
        return likelyOutput(all)
    }

    /** Moves the music to [o]. [refused] runs if the device keeps playing somewhere else. */
    @OptIn(UnstableApi::class)
    fun pick(o: Output, refused: () -> Unit) {
        val device = devices.firstOrNull { it.first == o }?.second ?: return
        // Picking what Android uses anyway goes back to following it. Older versions can't say, so there the pick stays.
        if (Build.VERSION.SDK_INT >= 33 && o == usual()) follow()
        else {
            picked = o
            player.setPreferredAudioDevice(device)
        }
        current = o
        // Some phones don't let music out of every output (often the earpiece).
        main.removeCallbacksAndMessages(CHECK)
        main.postAtTime({
            val real = if (player.isPlaying) routed() else null
            if (real != null && real != o && current == o) {
                if (picked == o) follow()
                refused()
            }
            update()
        }, CHECK, android.os.SystemClock.uptimeMillis() + 2500)
    }

    /** Goes where Android sends music, for its own output picker to change. */
    @OptIn(UnstableApi::class)
    fun follow() {
        if (picked == null) return
        picked = null
        player.setPreferredAudioDevice(null)
    }

    /** Makes the player's sound tracks, and hears from them when they move to another output. */
    @OptIn(UnstableApi::class)
    fun provider(ctx: Context): AudioOutputProvider = object : ForwardingAudioOutputProvider(AudioTrackAudioOutputProvider.Builder(ctx).build()) {
        override fun getAudioOutput(config: AudioOutputProvider.OutputConfig): AudioOutput {
            val out = super.getAudioOutput(config)
            (out as? AudioTrackAudioOutput)?.audioTrack?.let { t ->
                main.post { track = t }
                t.addOnRoutingChangedListener(AudioRouting.OnRoutingChangedListener { if (track === t) update() }, main)
            }
            return out
        }
    }

    private val CHECK = Any()
}
