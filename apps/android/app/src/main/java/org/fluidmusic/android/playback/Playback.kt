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
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.ShuffleOrder
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.fluidmusic.android.R
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.ListenTracker
import org.fluidmusic.android.data.PICK_FADE_IN_MAX
import org.fluidmusic.android.data.PICK_FADE_OUT
import org.fluidmusic.android.data.addEntry
import org.fluidmusic.android.data.entryFor
import org.fluidmusic.android.data.setPlayed
import org.fluidmusic.android.data.ProfileData
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.crossfadeGain
import org.fluidmusic.android.data.deckVolume
import org.fluidmusic.android.data.episodeKey
import org.fluidmusic.android.data.fadeGains
import org.fluidmusic.android.data.gainFactor
import org.fluidmusic.android.data.goOnWith
import org.fluidmusic.android.data.orderWith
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
    /** This song was pressed (or Next or Back was): it fades in faster. */
    private var picked = false
    /** You pressed another song: this one fades out first, then [leavingTo] changes to it. */
    private var leaving: Job? = null
    private var leavingTo: (() -> Unit)? = null
    /** Volume factor while [leaving] (1 = none). */
    private var leaveGain = 1.0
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
    fun init(ctx: Context, s: AppState, online: OnlineSongs) {
        if (::player.isInitialized) return
        state = s
        // The visuals hear the sound on its way to the speaker (see AudioTap).
        val renderers = object : DefaultRenderersFactory(ctx.applicationContext) {
            override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioOutputPlaybackParams: Boolean): AudioSink =
                DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(enableFloatOutput)
                    .setEnableAudioOutputPlaybackParameters(enableAudioOutputPlaybackParams)
                    .setAudioProcessors(arrayOf(TeeAudioProcessor(AudioTap)))
                    .setAudioOutputProvider(AudioOutputs.provider(context))
                    .build()
        }
        val sources = ResolvingDataSource.Factory(DefaultDataSource.Factory(ctx.applicationContext), online)
        player = ExoPlayer.Builder(ctx.applicationContext, renderers)
            .setMediaSourceFactory(DefaultMediaSourceFactory(sources))
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
                true, // handle audio focus
            )
            .setHandleAudioBecomingNoisy(true) // pause when headphones are unplugged
            .build()
        AudioOutputs.init(ctx.applicationContext, player)
        player.pauseAtEndOfMediaItems = !s.settings.gapless && s.settings.crossfade == 0
        player.addListener(object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                playing = isPlaying
                AudioTap.setPlaying(isPlaying, rate)
                AudioOutputs.update()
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
                    if (current != null && !isLive && leavingTo == null && player.repeatMode == Player.REPEAT_MODE_OFF) runOut(auto = true)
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
                picked = false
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
                    val why = t.external?.let { OnlineSongs.why(error, it.id) }
                    state.showToast("Can't play ${t.displayTitle}" + (why?.let { ": $it" } ?: ""))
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
    /** Set by the app: downloads a new song when the queue runs out. */
    var nextSong: NextSong? = null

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

    /** Plays a song from YouTube without saving it: its sound is fetched first (see OnlineSongs.kt). */
    fun playOnline(t: Track) {
        playTracks(listOf(t))
        sayGetting()
    }

    fun sayGetting() = state.showToast("Getting it from YouTube. This takes a few seconds.")

    /** `external` is true for commands from another device (never re-routed). */
    fun playTracks(list: List<Track>, start: Int = 0, external: Boolean = false) {
        if (list.isEmpty()) return
        remote?.takeIf { !external && it.target != null }?.let { return it.load(list, start) }
        // The app opens before this device's own library has started: play as soon as it has.
        state.localStart?.takeIf { it.isActive }?.let { starting ->
            state.scope.launch {
                starting.join()
                playTracks(list, start, external)
            }
            return
        }
        settle()
        // Another device's "Play on" seeks or pauses right after: no waiting.
        if (external) load(list, start) else leave { load(list, start) }
    }

    private fun load(list: List<Track>, start: Int) {
        saveEpisode(done = false, now = true)
        remember(withCurrent = true)
        session++
        looped = false
        queue = list
        fallbackTried.clear()
        val first = list[start.coerceIn(0, list.lastIndex)]
        // Episodes start where you left off.
        val at = first.podcast?.let { e -> (resumeAt(state.viewData.episodes?.get(episodeKey(e.feed, e.guid)), first.duration_ms / 1000.0) * 1000).toLong() } ?: 0L
        player.setMediaItems(list.mapNotNull { t -> urlFor(t)?.let { item(t, it) } }, start.coerceIn(0, list.lastIndex), at)
        if (player.shuffleModeEnabled) shuffleFrom(start.coerceIn(0, list.lastIndex))
        player.prepare()
        player.play()
        index = start.coerceIn(0, list.lastIndex)
        from = index
        lastEpisode = first.takeIf { it.podcast != null }
        lastPos = at
        lastLen = first.duration_ms
        fadeIn = false
        picked = false
        applyRate()
        applyVolume()
    }

    // ---------- pressing another song while one plays ----------

    /**
     * Runs [move] (which changes the song) with the crossfade: the song playing
     * fades out quickly, then the new one fades in. At once when crossfade is
     * off or nothing is sounding.
     */
    private fun leave(move: () -> Unit) {
        settle()
        val t = current
        val fades = state.settings.crossfade > 0 && t != null && t.podcast == null && t.radio == null &&
            player.playWhenReady && player.playbackState != Player.STATE_ENDED && player.playerError == null
        // Pressed again before the last one was heard: nothing to fade out.
        if (!fades || !player.isPlaying || player.volume < 0.05f) return arrive(fades, move)
        leavingTo = move
        leaving = state.scope.launch {
            val start = System.nanoTime()
            val level = leaveGain
            while (isActive) {
                val p = (System.nanoTime() - start) / 1e9 / PICK_FADE_OUT
                leaveGain = level * fadeGains(p).out
                applyVolume()
                if (p >= 1) break
                delay(20)
            }
            settle()
        }
    }

    /** Changes the song now if one is on its way out. */
    private fun settle() {
        val move = leavingTo ?: return
        leavingTo = null
        leaving?.cancel()
        leaving = null
        // Paused meanwhile (a headset, a call): the new song waits too.
        val paused = !player.playWhenReady
        arrive(!paused, move)
        if (paused) player.pause()
    }

    private fun arrive(fades: Boolean, move: () -> Unit) {
        // Silent until the new song's own fade is set, so there's no blip in between.
        if (fades) leaveGain = 0.0
        move()
        if (fades && current?.podcast == null && current?.radio == null) {
            fadeIn = true
            picked = true
        }
        leaveGain = 1.0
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
        val fade = crossfadeGain(player.currentPosition / 1000.0, dur / 1000.0, rate.toDouble(), s.crossfade, hasNext, canFade, fadeIn, if (picked) PICK_FADE_IN_MAX else Double.MAX_VALUE)
        player.volume = deckVolume(1.0, gainFactor(t, s.normalize), fade * leaveGain).toFloat()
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
        settle()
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
        if (leavingTo != null) {
            settle()
            return player.pause()
        }
        if (player.isPlaying) player.pause() else {
            // A live stream paused for a while is stale: rejoin it live.
            if (isLive) player.seekToDefaultPosition()
            player.play()
        }
    }

    fun next(external: Boolean = false) {
        if (!external) remoteTarget()?.let { return it.command("next") }
        settle()
        if (isLive || player.mediaItemCount == 0) return
        when {
            player.hasNextMediaItem() -> {
                val was = current?.id
                // If the song ended while it faded out, the next one already plays.
                leave { if (current?.id == was) goOn { player.seekToNextMediaItem() } }
            }
            // Repeating one song counts as having no next one: Next goes round.
            player.repeatMode != Player.REPEAT_MODE_OFF -> leave { startOver() }
            else -> runOut(auto = false)
        }
    }

    fun previous(external: Boolean = false) {
        if (!external) remoteTarget()?.let { return it.command("previous") }
        settle()
        if (isLive || player.mediaItemCount == 0) return
        // Turned on in Settings: the first press starts the song over.
        if (state.settings.backRestarts && player.currentPosition > 3000) {
            fadeIn = false
            return goOn { player.seekTo(0) }
        }
        val before = if (index == from && !looped) takeEarlier() else null
        val move: () -> Unit = {
            when {
                before != null && insert(before, index, order().indexOf(index)) -> {
                    from = index - 1
                    player.seekTo(from, 0)
                }
                player.hasPreviousMediaItem() -> player.seekToPreviousMediaItem()
                looped -> player.seekTo(player.currentTimeline.getLastWindowIndex(player.shuffleModeEnabled), 0)
                // Nothing played before this one: start it over.
                else -> player.seekTo(0)
            }
        }
        val changes = before != null || looped || player.hasPreviousMediaItem()
        if (changes) leave { goOn(move) } else goOn(move)
    }

    /** Moves to another song, and plays on when the last one had ended. */
    private fun goOn(move: () -> Unit) {
        val ended = player.playbackState == Player.STATE_ENDED
        move()
        resume()
        if (ended) player.play()
    }

    // ---------- when the queue runs out ----------

    /** Counts the queues played, so a download asked for in one doesn't land in another. */
    private var session = 0
    /** Similar songs are being picked: more presses of Next wait for them. */
    private var picking = false
    /** The queue went round from its end to its start, so Back from the first song goes to the last. */
    private var looped = false

    /**
     * The queue has no next song: the last one ended ([auto]), or you pressed
     * Next on it. Plays similar songs you have, else starts over, and downloads
     * a new song to play after that (Settings › Playback). Next always plays
     * something, whatever is turned off there. The same as the desktop app.
     */
    private fun runOut(auto: Boolean) {
        val last = current ?: return
        if (picking) return
        // Episodes don't run into music by themselves.
        if (last.podcast != null) {
            if (!auto) startOver()
            return
        }
        val s = state.settings
        val at = session
        var stopped = false
        val coming = nextSong?.download(
            last,
            starting = { state.showToast("Downloading “$it” to play next") },
            ready = { t ->
                if (t != null && at == session && remoteTarget() == null && current != null && insertNext(t)) {
                    // Nothing else to play meanwhile, and you haven't started it again: go on.
                    if (stopped && player.playbackState == Player.STATE_ENDED) goOn { player.seekToNextMediaItem() }
                }
            },
        ) == true
        fun otherwise() {
            if (!auto || s.nextLoop) leave { startOver() } else stopped = coming
        }
        if (!s.autoplay) return otherwise()
        picking = true
        state.scope.launch {
            val picks = try {
                similarAfter(last, auto)
            } finally {
                picking = false
            }
            // Something else started while the songs were picked: leave it.
            if (at != session || current?.id != last.id || remoteTarget() != null) return@launch
            when {
                // A download arrived meanwhile: that's next.
                player.hasNextMediaItem() -> leave { goOn { player.seekToNextMediaItem() } }
                append(picks) -> {
                    leave { goOn { player.seekToNextMediaItem() } }
                    state.showToast("Playing similar songs. Change this in Settings › Playback")
                }
                else -> otherwise()
            }
        }
    }

    /** The queue again, from its first song. */
    private fun startOver() {
        looped = true
        player.seekTo(player.currentTimeline.getFirstWindowIndex(player.shuffleModeEnabled), 0)
        resume()
        player.play()
    }

    /** Songs like the last one that weren't in the queue: from your library, plus suggestions when they're on. */
    private suspend fun similarAfter(last: Track, auto: Boolean): List<Track> {
        val had = queue.map { it.id }.toSet()
        val key = state.trackKey(last)
        val listed = state.viewData.playlists.filter { key in it.tracks }.flatMap { it.tracks }.toSet()
        val own = goOnWith(last, state.visibleTracks, { state.trackKey(it) in listed }).filter { it.id !in had }.take(20)
        // You pressed Next: your own songs start right away, without asking a server.
        if (own.isNotEmpty() && !auto) return own
        // A slow server doesn't hold the music up.
        val mix = withTimeoutOrNull(6000) { discovery?.songMix(last) }.orEmpty()
        val fresh = mix.filter { it.external != null && it.id !in had }.distinctBy { it.id }
        val out = own.toMutableList()
        fresh.forEachIndexed { i, f -> out.add(minOf(out.size, 2 + i * 4), f) }
        return out.take(20)
    }

    // ---------- the play order ----------

    /** The songs of the queue in the order they play. */
    private fun order(): List<Int> {
        val tl = player.currentTimeline
        val shuffled = player.shuffleModeEnabled
        val out = ArrayList<Int>(tl.windowCount)
        var i = tl.getFirstWindowIndex(shuffled)
        while (i != C.INDEX_UNSET && out.size < tl.windowCount) {
            out += i
            i = tl.getNextWindowIndex(i, Player.REPEAT_MODE_OFF, shuffled)
        }
        return out
    }

    @OptIn(UnstableApi::class)
    private fun setOrder(order: List<Int>) {
        if (order.size == player.mediaItemCount) player.setShuffleOrder(ShuffleOrder.DefaultShuffleOrder(order.toIntArray(), System.nanoTime()))
    }

    /** Shuffles with [first] at the start, so every other song still comes after it. */
    private fun shuffleFrom(first: Int) {
        val rest = (0 until player.mediaItemCount).filter { it != first }.shuffled()
        setOrder(listOf(first) + rest)
    }

    /** Puts a song in the list at [at], [pos]th to play (the player alone would put it anywhere while shuffled). */
    private fun insert(t: Track, at: Int, pos: Int): Boolean {
        val url = urlFor(t) ?: return false
        val next = orderWith(order(), at, pos)
        queue = queue.toMutableList().apply { add(at, t) }
        player.addMediaItem(at, item(t, url))
        if (player.shuffleModeEnabled) setOrder(next)
        index = player.currentMediaItemIndex
        if (at <= from) from++
        return true
    }

    /** Puts a song right after the one playing. */
    private fun insertNext(t: Track): Boolean = insert(t, (player.currentMediaItemIndex + 1).coerceAtMost(queue.size), order().indexOf(player.currentMediaItemIndex) + 1)

    /** Adds songs at the end of the queue. */
    private fun append(list: List<Track>): Boolean {
        val items = list.mapNotNull { t -> urlFor(t)?.let { t to item(t, it) } }
        if (items.isEmpty()) return false
        val before = order()
        val at = queue.size
        queue = queue + items.map { it.first }
        player.addMediaItems(items.map { it.second })
        if (player.shuffleModeEnabled) setOrder(before + items.indices.map { at + it })
        return true
    }

    // ---------- what played before this queue ----------

    /** Songs played before the current queue, oldest first, so Back can go to them. */
    private var earlier = listOf<Track>()
    /** Where the song you picked is in the queue: what comes before it wasn't played from here. */
    private var from = 0

    /** The queue is about to be replaced or reshuffled: remember what played from it. */
    private fun remember(withCurrent: Boolean) {
        val order = order()
        val pos = order.indexOf(index)
        if (pos < 0) return
        val start = order.indexOf(from).coerceIn(0, pos)
        val heard = order.subList(start, if (withCurrent) pos + 1 else pos).mapNotNull { queue.getOrNull(it) }
        earlier = (earlier + heard.filter { it.radio == null && it.podcast == null }).takeLast(100)
    }

    /** The song before the current queue, if it's still there to play. */
    private fun takeEarlier(): Track? {
        while (earlier.isNotEmpty()) {
            val t = earlier.last()
            earlier = earlier.dropLast(1)
            // Deleted or hidden since: skip it. Otherwise with its details as they are now.
            val now = if (t.isLibrary) state.visibleTracks.firstOrNull { it.id == t.id } else t.takeIf { !state.inDecoy }
            if (now != null && now.id != current?.id) return now
        }
        return null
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
        settle()
        fadeIn = false
        player.seekTo(ms)
    }

    fun toggleShuffle() {
        settle()
        // A new order: Back still goes to what you heard.
        remember(withCurrent = false)
        from = index
        looped = false
        val on = !player.shuffleModeEnabled
        if (on && index >= 0) shuffleFrom(index)
        player.shuffleModeEnabled = on
    }

    fun cycleRepeat() {
        player.repeatMode = when (player.repeatMode) {
            Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
            Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
    }

    fun playNext(t: Track) {
        settle()
        if (queue.isEmpty()) return playTracks(listOf(t))
        if (!insertNext(t)) return
        state.showToast("${t.displayTitle} plays next")
    }

    fun addToQueue(t: Track) {
        settle()
        if (queue.isEmpty()) return playTracks(listOf(t))
        if (!append(listOf(t))) return
        state.showToast("Added ${t.displayTitle} to the queue")
    }

    fun jumpTo(i: Int) {
        // Instead of the song pressed just before: [i] is a place in the queue as it is now.
        leaving?.cancel()
        leavingTo = null
        leave {
            player.seekTo(i, 0)
            resume()
            player.play()
        }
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

    /** Takes deleted songs out of the queue; when one is playing, the next song that stays takes over. */
    fun drop(ids: Set<Long>) {
        if (!::player.isInitialized) return
        settle()
        for (i in queue.indices.reversed()) {
            if (!queue[i].isLibrary || queue[i].id !in ids) continue
            // The song you picked is deleted: what plays after it takes its place for Back.
            if (from == i) from = order().let { o -> o.getOrNull(o.indexOf(i) + 1) } ?: 0
            if (from > i) from--
            queue = queue.filterIndexed { n, _ -> n != i }
            if (i < player.mediaItemCount) player.removeMediaItem(i)
        }
        index = if (queue.isEmpty()) -1 else player.currentMediaItemIndex
    }

    /** In decoy mode, songs outside the decoy leave the queue (and stop if playing). */
    fun restrictTo(visible: (Track) -> Boolean) {
        settle()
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
        from = index
    }

    /**
     * Opens Android's output switcher (speaker, wired, Bluetooth, Cast and
     * other routes the system knows). Falls back to Bluetooth settings.
     */
    fun openOutputSwitcher(ctx: Context) {
        // What's picked there counts, not what was picked here before.
        AudioOutputs.follow()
        if (Build.VERSION.SDK_INT >= 34 && runCatching { MediaRouter2.getInstance(ctx).showSystemOutputSwitcher() }.getOrDefault(false)) return
        // Android 12 and 13 open it with a broadcast (the same one AndroidX uses).
        if (Build.VERSION.SDK_INT in 31..33) {
            val ask = Intent("com.android.systemui.action.LAUNCH_MEDIA_OUTPUT_DIALOG").setPackage("com.android.systemui").putExtra("package_name", ctx.packageName)
            if (runCatching { ctx.packageManager.queryBroadcastReceivers(ask, 0).isNotEmpty() }.getOrDefault(false)) return ctx.sendBroadcast(ask)
        }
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
