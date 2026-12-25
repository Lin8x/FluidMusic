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
import androidx.annotation.OptIn
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.fluidmusic.android.R
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.ListenTracker
import org.fluidmusic.android.data.addEntry
import org.fluidmusic.android.data.entryFor
import org.fluidmusic.android.data.setPlayed
import org.fluidmusic.android.data.ProfileData
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.crossfadeGain
import org.fluidmusic.android.data.deckVolume
import org.fluidmusic.android.data.episodeKey
import org.fluidmusic.android.data.gainFactor
import org.fluidmusic.android.data.progressEntry
import org.fluidmusic.android.data.resumeAt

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

    /** The current item is live radio: no seeking, no next or previous. */
    val isLive: Boolean get() = current?.radio != null

    /** The current item is a podcast episode: speed and skip buttons. */
    val isPodcast: Boolean get() = current?.podcast != null

    /** The playback rate now (podcast speed for episodes, else 1). */
    var rate by mutableStateOf(1f)
        private set

    /** Runs while playing: volume (ReplayGain and crossfade) and episode progress. */
    private var ticker: Job? = null
    /** This song began by running into it from the previous one with a crossfade. */
    private var fadeIn = false
    /** The podcast episode playing and where it got to, so its progress can be saved after it changes. */
    private var lastEpisode: Track? = null
    private var lastPos = 0L
    private var lastLen = 0L
    private var lastSavedAt = 0L

    private val fallbackTried = mutableSetOf<Long>()

    /** Decides when a play counts for listening history and Rewind (same rule as the desktop app). */
    private val listen = ListenTracker(
        now = { System.currentTimeMillis() },
        counted = { t, at, ms -> countPlay(t, at, ms) },
        played = { id, ms -> state.update { d -> setPlayed(d.history, id, ms)?.let { d.copy(history = it) } ?: d } },
    )

    private fun countPlay(t: Track, at: Long, ms: Long): String? {
        if (state.active == null || state.inDecoy) return null
        val e = entryFor(t, at, ms)
        state.update { d -> d.copy(history = addEntry(d.history, e, d.history_cleared_at ?: 0)) }
        return e.id
    }

    @OptIn(UnstableApi::class)
    fun init(ctx: Context, s: AppState) {
        if (::player.isInitialized) return
        state = s
        // The visuals hear the sound on its way to the speaker (see AudioTap).
        val renderers = object : DefaultRenderersFactory(ctx.applicationContext) {
            override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioOutputPlaybackParams: Boolean): AudioSink =
                DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioOutputPlaybackParameters(enableAudioOutputPlaybackParams)
                    .setAudioProcessors(arrayOf(TeeAudioProcessor(AudioTap)))
                    .build()
        }
        player = ExoPlayer.Builder(ctx.applicationContext, renderers)
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
                true, // handle audio focus
            )
            .setHandleAudioBecomingNoisy(true) // pause when headphones are unplugged
            .build()
        player.pauseAtEndOfMediaItems = !s.settings.gapless && s.settings.crossfade == 0
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                playing = isPlaying
                AudioTap.setPlaying(isPlaying, rate)
                if (isPlaying) startTicker() else {
                    ticker?.cancel()
                    listen.pause()
                    // A pause saves an episode's place right away (and syncs it).
                    saveEpisode(done = false, now = true)
                }
            }

            override fun onPlaybackStateChanged(st: Int) {
                buffering = st == Player.STATE_BUFFERING
                if (st == Player.STATE_ENDED) {
                    current?.radio?.let { state.showToast(state.str(R.string.radio_stopped, current!!.displayTitle)) }
                    if (current?.podcast != null) saveEpisode(done = true, now = true)
                    // Autoplay: the queue ran out, so keep going with similar songs.
                    val last = current
                    if (last != null && last.radio == null && last.podcast == null && state.settings.autoplay && player.repeatMode == Player.REPEAT_MODE_OFF) {
                        state.scope.launch { autoplayAfter(last) }
                    }
                }
            }

            override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                // Gapless off: the player stops at the end of each song, then the next one starts.
                if (!playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM && player.hasNextMediaItem()) {
                    player.seekToNextMediaItem()
                    player.play()
                }
            }

            override fun onMediaItemTransition(item: MediaItem?, reason: Int) {
                val before = lastEpisode
                if (before != null && before.id != current?.id) {
                    // The episode that just ran out counts as played; one you skipped keeps its place.
                    saveEpisodeAt(before, if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) lastLen else lastPos, lastLen, reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO)
                }
                val prevTrack = queue.getOrNull(index)
                AudioTap.songChanged()
                index = player.currentMediaItemIndex
                val cur = current
                lastEpisode = cur?.takeIf { it.podcast != null }
                lastPos = 0
                lastLen = cur?.duration_ms ?: 0
                fadeIn = reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO && state.settings.crossfade > 0 &&
                    cur?.podcast == null && prevTrack?.podcast == null && cur?.radio == null
                applyRate()
                applyVolume()
                cur?.let { discovery?.recordPlay(it) }
                listen.start(cur)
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
                if (t.radio != null) {
                    state.showToast(state.str(R.string.radio_cant_play, t.displayTitle))
                    return
                }
                if (t.isLibrary && state.health?.transcoding == true && fallbackTried.add(t.id)) {
                    val at = player.currentPosition
                    player.replaceMediaItem(index, item(t, api.streamUrl(t.id, "High", true)))
                    player.prepare()
                    player.seekTo(index, at)
                    player.play()
                } else {
                    state.showToast("Can't play ${t.displayTitle}")
                    // Go on with the next song instead of stopping on this one.
                    if (player.hasNextMediaItem()) {
                        player.seekToNextMediaItem()
                        resume()
                    }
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
        t.radio?.let { return api.radioStreamUrl(it) }
        t.podcast?.let { return api.podcastStreamUrl(it) }
        t.external?.let { return api.externalStreamUrl(it) }
        state.downloads.file(state.downloadServer, t)?.let { return android.net.Uri.fromFile(it).toString() }
        return api.streamUrl(t.id, state.settings.streamQ, state.health?.transcoding == true)
    }

    private fun item(t: Track, url: String): MediaItem {
        val api = state.api
        val meta = MediaMetadata.Builder()
            .setTitle(t.displayTitle)
            .setArtist(t.displayArtist)
            .setAlbumTitle(t.album)
            .apply {
                val art = api?.coverFor(t)
                if (art != null) setArtworkUri(Uri.parse(art))
            }
            .build()
        return MediaItem.Builder().setMediaId(t.id.toString()).setUri(url).setMediaMetadata(meta).build()
    }

    /** `external` is true for commands from another device (never re-routed). */
    fun playTracks(list: List<Track>, start: Int = 0, external: Boolean = false) {
        if (list.isEmpty()) return
        remote?.takeIf { !external && it.target != null }?.let { return it.load(list, start) }
        saveEpisode(done = false, now = true)
        queue = list
        fallbackTried.clear()
        val first = list[start.coerceIn(0, list.lastIndex)]
        // Episodes start where you left off.
        val at = first.podcast?.let { e -> (resumeAt(state.viewData.episodes?.get(episodeKey(e.feed, e.guid)), first.duration_ms / 1000.0) * 1000).toLong() } ?: 0L
        player.setMediaItems(list.mapNotNull { t -> urlFor(t)?.let { item(t, it) } }, start.coerceIn(0, list.lastIndex), at)
        player.prepare()
        player.play()
        index = start
        lastEpisode = first.takeIf { it.podcast != null }
        lastPos = at
        lastLen = first.duration_ms
        fadeIn = false
        applyRate()
        applyVolume()
    }

    // ---------- volume, crossfade, gapless, speed ----------

    /** Applies the profile's playback settings (call when they change). */
    @OptIn(UnstableApi::class)
    fun applySettings() {
        if (!::player.isInitialized) return
        val s = state.settings
        // With a crossfade the fade covers the join, so the player keeps going.
        player.pauseAtEndOfMediaItems = !s.gapless && s.crossfade == 0
        applyRate()
        applyVolume()
    }

    private fun applyRate() {
        val r = if (current?.podcast != null) state.settings.podcastSpeed.toFloat() else 1f
        if (player.playbackParameters.speed != r) player.setPlaybackSpeed(r)
        rate = r
        AudioTap.setPlaying(playing, r)
    }

    private fun applyVolume() {
        val t = current
        val s = state.settings
        val canFade = t?.podcast == null && t?.radio == null && queue.getOrNull(index + 1)?.podcast == null
        val hasNext = player.hasNextMediaItem() && player.repeatMode != Player.REPEAT_MODE_ONE
        val dur = player.duration.takeIf { it > 0 } ?: t?.duration_ms ?: 0
        val fade = crossfadeGain(player.currentPosition / 1000.0, dur / 1000.0, rate.toDouble(), s.crossfade, hasNext, canFade, fadeIn)
        player.volume = deckVolume(1.0, gainFactor(t, s.normalize), fade).toFloat()
    }

    private fun startTicker() {
        ticker?.cancel()
        ticker = state.scope.launch {
            while (isActive) {
                applyVolume()
                if (playing) {
                    if (!listen.isFor(current)) listen.start(current)
                    val len = player.duration.takeIf { it > 0 } ?: current?.duration_ms ?: 0
                    listen.progress(player.currentPosition / 1000.0, len / 1000.0)
                }
                if (current?.podcast != null) {
                    lastPos = player.currentPosition
                    player.duration.takeIf { it > 0 }?.let { lastLen = it }
                    // While playing, an episode's place is saved every 30 s (synced with the next regular sync).
                    if (System.currentTimeMillis() - lastSavedAt > 30_000) saveEpisode(done = false, now = false)
                }
                delay(if (state.settings.crossfade > 0) 50 else 250)
            }
        }
    }

    // ---------- podcast progress ----------

    private fun saveEpisode(done: Boolean, now: Boolean) {
        val t = current?.takeIf { it.podcast != null } ?: return
        if (!::player.isInitialized) return
        val len = player.duration.takeIf { it > 0 } ?: t.duration_ms
        saveEpisodeAt(t, player.currentPosition, len, done, now)
    }

    private fun saveEpisodeAt(t: Track, posMs: Long, lenMs: Long, done: Boolean, now: Boolean = true) {
        val e = t.podcast ?: return
        if (state.active == null || state.inDecoy) return
        val k = episodeKey(e.feed, e.guid)
        val entry = progressEntry(state.viewData.episodes?.get(k), posMs / 1000.0, lenMs / 1000.0, done, state.now()) ?: return
        lastSavedAt = System.currentTimeMillis()
        val patch = { x: ProfileData -> x.copy(episodes = (x.episodes ?: emptyMap()) + (k to entry)) }
        if (now) state.update(patch) else state.replace(patch(state.data))
    }

    /** Skips back or forward by `deltaS` seconds (podcasts: −15 / +30). */
    fun skipBy(deltaS: Int) {
        if (isLive) return
        val d = player.duration.takeIf { it > 0 } ?: Long.MAX_VALUE
        player.seekTo((player.currentPosition + deltaS * 1000L).coerceIn(0, d))
    }

    fun shufflePlay(list: List<Track>) {
        if (list.isEmpty()) return
        player.shuffleModeEnabled = true
        playTracks(list, list.indices.random())
    }

    private fun remoteTarget() = remote?.takeIf { it.target != null }

    fun toggle() {
        remoteTarget()?.let { r -> return r.command(if (r.targetState?.playing == true) "pause" else "play") }
        if (player.isPlaying) player.pause() else {
            // A live stream paused for a while is stale: rejoin it live.
            if (isLive) player.seekToDefaultPosition()
            player.play()
        }
    }

    fun next(external: Boolean = false) {
        if (!external) remoteTarget()?.let { return it.command("next") }
        if (isLive || player.mediaItemCount == 0) return
        if (player.hasNextMediaItem()) player.seekToNextMediaItem()
        // The last song: back to the first, so Next always does something.
        else player.seekTo(player.currentTimeline.getFirstWindowIndex(player.shuffleModeEnabled), 0)
        resume()
    }

    fun previous(external: Boolean = false) {
        if (!external) remoteTarget()?.let { return it.command("previous") }
        if (isLive || player.mediaItemCount == 0) return
        player.seekToPrevious()
        resume()
    }

    /**
     * After a song failed to play the player stops and waits: seeking alone
     * leaves it stuck on the next song too. Starts it again.
     */
    private fun resume() {
        if (player.playbackState == Player.STATE_IDLE || player.playerError != null) {
            player.prepare()
            player.play()
        }
    }

    fun seek(ms: Long, external: Boolean = false) {
        if (isLive && remoteTarget() == null) return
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

    /** Adds a mix like the last song (your library, plus suggestions when they're on) and plays on. */
    private suspend fun autoplayAfter(last: Track) {
        val mix = runCatching { discovery?.songMix(last) }.getOrNull()
            ?: (listOf(last) + state.visibleTracks.filter { it.id != last.id && it.artistNames.any { a -> a in last.artistNames } }.shuffled())
        if (current?.id != last.id || player.playbackState != Player.STATE_ENDED) return
        val had = queue.map { it.id }.toMutableSet()
        var picks = mix.filter { had.add(it.id) }.take(20)
        if (picks.isEmpty()) picks = state.visibleTracks.shuffled().filter { had.add(it.id) }.take(20)
        if (picks.isEmpty()) return
        val items = picks.mapNotNull { t -> urlFor(t)?.let { t to item(t, it) } }
        if (items.isEmpty()) return
        player.addMediaItems(items.map { it.second })
        queue = queue + items.map { it.first }
        player.seekToNextMediaItem()
        player.prepare()
        player.play()
        state.showToast("Autoplay: playing similar songs. Turn it off in Settings › Playback")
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
        resume()
        player.play()
    }

    /**
     * Swaps the library's songs in the queue for [fresh] copies (after their
     * details or cover were changed), so Now playing, the queue and the
     * notification show the new details. Playback carries on.
     */
    fun refreshDetails(fresh: List<Track>) {
        if (queue.isEmpty() || !::player.isInitialized) return
        val byId = fresh.associateBy { it.id }
        var changed = false
        val next = queue.mapIndexed { i, old ->
            val now = (if (old.isLibrary) byId[old.id] else null) ?: return@mapIndexed old
            // Same address, new title, artist and artwork: the player keeps playing.
            val had = if (i < player.mediaItemCount) player.getMediaItemAt(i) else null
            val uri = had?.localConfiguration?.uri
            val art = state.api?.coverFor(now)
            val stale = now != old || (art != null && had?.mediaMetadata?.artworkUri?.toString() != art)
            if (!stale) return@mapIndexed old
            changed = true
            if (had != null && uri != null && had.mediaId == old.id.toString()) {
                player.replaceMediaItem(i, item(now, uri.toString()))
            }
            now
        }
        if (changed) queue = next
    }

    /** Takes a deleted song out of the queue; when it's playing, the next song takes over. */
    fun drop(id: Long) {
        if (!::player.isInitialized) return
        for (i in queue.indices.reversed()) {
            if (!queue[i].isLibrary || queue[i].id != id) continue
            queue = queue.filterIndexed { n, _ -> n != i }
            if (i < player.mediaItemCount) player.removeMediaItem(i)
        }
        index = if (queue.isEmpty()) -1 else player.currentMediaItemIndex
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
