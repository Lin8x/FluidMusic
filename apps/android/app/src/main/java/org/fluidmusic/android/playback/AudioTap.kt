package org.fluidmusic.android.playback

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import org.fluidmusic.android.data.AudioAnalyser
import org.fluidmusic.android.data.AudioFrame
import org.fluidmusic.android.data.LISTEN_SECONDS
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Hears what the player plays, so the Now playing visuals move with the
 * song itself. The player hands every buffer of decoded sound to [handleBuffer]
 * on its way to the speaker (no recording permission: it's our own audio),
 * where it's analysed into [AudioFrame]s. The sound reaches the speaker a
 * little after it's analysed, so [read] keeps its own clock of what's being
 * heard now and hands out the frame for that moment.
 */
@OptIn(UnstableApi::class)
object AudioTap : TeeAudioProcessor.AudioBufferSink {
    /** Bands in each frame (the Bars visual has one bar each). */
    const val BANDS = 40

    private val lock = Any()
    private val analyser = AudioAnalyser(BANDS)
    private val frames = ArrayDeque<AudioFrame>()
    private var encoding = C.ENCODING_INVALID
    private var channels = 0

    /** The last moments of sound, for hearing which instruments play: a ring, [ringAt] next to write. */
    private var ring = FloatArray(0)
    private var ringAt = 0
    private var ringFill = 0
    private var sampleRate = 0

    /** Seconds of sound analysed since the last flush (the end of what's queued for the speaker). */
    private var queuedTo = 0.0
    /** The heard-now clock, in the same seconds: where it was at [clockAt], and whether it's running. */
    private var clock = 0.0
    private var clockAt = 0L
    private var running = false
    private var speed = 1f
    /** No sound since the last flush yet: the clock starts with the first. */
    private var waiting = true
    @Volatile private var lastSoundAt = 0L

    override fun flush(sampleRateHz: Int, channelCount: Int, encoding: Int) {
        synchronized(lock) {
            this.encoding = encoding
            channels = channelCount
            analyser.reset(sampleRateHz)
            sampleRate = sampleRateHz
            val size = (LISTEN_SECONDS * sampleRateHz).toInt() + 64
            if (ring.size != size) ring = FloatArray(size)
            ringAt = 0
            ringFill = 0
            frames.clear()
            queuedTo = 0.0
            clock = 0.0
            waiting = true
        }
    }

    override fun handleBuffer(buffer: ByteBuffer) {
        val enc = encoding
        val ch = channels
        if (ch <= 0 || (enc != C.ENCODING_PCM_16BIT && enc != C.ENCODING_PCM_FLOAT)) return
        val b = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        val bytes = if (enc == C.ENCODING_PCM_16BIT) 2 else 4
        val made = ArrayList<AudioFrame>(4)
        synchronized(lock) {
            while (b.remaining() >= ch * bytes) {
                var sum = 0f
                for (c in 0 until ch) sum += if (bytes == 2) b.short / 32768f else b.float
                val mono = sum / ch
                if (ring.isNotEmpty()) {
                    ring[ringAt] = mono
                    ringAt = (ringAt + 1) % ring.size
                    if (ringFill < ring.size) ringFill++
                }
                if (analyser.add(mono)) made += analyser.frame()
            }
            if (made.isEmpty()) return
            if (waiting) {
                waiting = false
                clockAt = System.nanoTime()
            }
            for (f in made) {
                frames.addLast(f)
                queuedTo = f.at + f.length
            }
            // Nobody's reading (the app is in the background): keep only the last few seconds.
            while (frames.size > 400) frames.removeFirst()
        }
        lastSoundAt = System.nanoTime()
    }

    /** The player started or stopped making sound, or changed speed. */
    fun setPlaying(playing: Boolean, rate: Float) {
        synchronized(lock) {
            clock = clockNow(System.nanoTime())
            clockAt = System.nanoTime()
            running = playing
            speed = rate
        }
    }

    /** A new song starts: its instruments aren't the last one's. */
    fun songChanged() {
        synchronized(lock) { ringFill = 0 }
    }

    private fun clockNow(now: Long): Double =
        if (running && !waiting) clock + (now - clockAt) / 1e9 * speed else clock

    /** What's being heard now, for one drawn frame. */
    class Now(val bands: FloatArray, val level: Float, val bass: Float, val beats: Int)

    /**
     * The frame being heard now, and how many beats started since the last
     * call; null when there's been no sound to hear for a moment (paused,
     * playing on another device, or Android didn't hand the sound over).
     */
    fun read(): Now? {
        val now = System.nanoTime()
        if (now - lastSoundAt > 1_500_000_000L) return null
        synchronized(lock) {
            var t = clockNow(now)
            // Far behind (the clock stalled) or ahead (the sound ran dry): catch up.
            if (queuedTo - t > 2.5) t = queuedTo - .4
            if (t > queuedTo) t = queuedTo
            clock = t
            clockAt = now
            var beats = 0
            var cur: AudioFrame? = null
            while (frames.isNotEmpty() && frames.first().at <= t) {
                val f = frames.removeFirst()
                if (f.beat) beats++
                cur = f
            }
            // Keep the one being heard, for the next call.
            cur?.let { frames.addFirst(AudioFrame(it.at, it.length, it.bands, it.level, it.bass, false)) }
            val f = cur ?: frames.firstOrNull() ?: return null
            return Now(f.bands, f.level, f.bass, beats)
        }
    }

    /** The last [LISTEN_SECONDS] of sound (mono) and its sample rate, or null until there's that much. */
    fun recent(): Pair<FloatArray, Int>? {
        if (System.nanoTime() - lastSoundAt > 1_500_000_000L) return null
        synchronized(lock) {
            if (ring.isEmpty() || ringFill < ring.size) return null
            return FloatArray(ring.size) { ring[(ringAt + it) % ring.size] } to sampleRate
        }
    }
}
