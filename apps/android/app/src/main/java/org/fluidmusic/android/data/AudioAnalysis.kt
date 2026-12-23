package org.fluidmusic.android.data

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

// Listening to what's playing, for the Now playing visuals: how loud each
// part of the sound is and where the beats fall. Pure Kotlin, so it's tested on
// the JVM; the player feeds it in playback/AudioTap.kt.

/** One slice of sound (about 23 ms): band levels 0..1 from low to high, overall level, bass, and whether a beat starts in it. */
class AudioFrame(
    /** When the slice starts, in seconds of sound since the analyser was reset. */
    val at: Double,
    val length: Double,
    val bands: FloatArray,
    val level: Float,
    val bass: Float,
    val beat: Boolean,
)

/** Visuals that can be chosen, in the order they're offered. "Auto" draws the instruments in each song. */
val VISUAL_CHOICES = listOf("Auto", "Waves", "Bars", "Pulse", "Orbit", "Off")

/** A visual name as the app uses it, or null for one it doesn't know. */
fun visualOrNull(v: String?): String? = VISUAL_CHOICES.firstOrNull { it.equals(v?.trim(), ignoreCase = true) }

/** The visual to show for a song: its own choice, else the app's setting. */
fun resolveVisual(songChoice: String?, setting: String): String = visualOrNull(songChoice) ?: visualOrNull(setting) ?: "Auto"

/**
 * Turns samples (mono, -1..1) into [AudioFrame]s: a 1024-point FFT per
 * slice, [bandCount] bands spaced like hearing (log), and beats found by a
 * jump in the low end (spectral flux against its recent average).
 */
class AudioAnalyser(private val bandCount: Int = 40) {
    private val n = 1024
    private val half = n / 2
    private val window = FloatArray(n) { (0.5 - 0.5 * cos(2 * PI * it / (n - 1))).toFloat() }
    private val buf = FloatArray(n)
    private var fill = 0
    private val re = FloatArray(n)
    private val im = FloatArray(n)
    private val prev = FloatArray(half)
    private var sampleRate = 44100
    private var ranges: List<IntRange> = emptyList()
    private var bassBins = 1..4
    private var fluxBins = 1..40
    private var position = 0.0

    // Beats: recent flux values and when the last beat was.
    private val history = FloatArray(43)
    private var historyLen = 0
    private var historyAt = 0
    private var lastBeat = -1.0

    init {
        reset(44100)
    }

    /** Starts over (after a seek, a new song or a new format). */
    fun reset(rate: Int) {
        sampleRate = if (rate > 0) rate else 44100
        fill = 0
        position = 0.0
        prev.fill(0f)
        historyLen = 0
        historyAt = 0
        lastBeat = -1.0
        val hz = sampleRate.toDouble() / n
        val lo = 40.0
        val hi = min(16000.0, sampleRate / 2.0 * .95)
        ranges = List(bandCount) { i ->
            val a = lo * (hi / lo).pow(i.toDouble() / bandCount)
            val b = lo * (hi / lo).pow((i + 1).toDouble() / bandCount)
            val x = (a / hz).toInt().coerceIn(1, half - 1)
            val y = (b / hz).toInt().coerceIn(x, half - 1)
            x..y
        }
        bassBins = 1..max(1, (150 / hz).toInt())
        fluxBins = 1..max(2, (2500 / hz).toInt()).coerceAtMost(half - 1)
    }

    /** Adds a sample; true when a slice is full and [frame] should be called. */
    fun add(sample: Float): Boolean {
        buf[fill++] = sample
        return fill == n
    }

    /** Analyses the full slice and starts the next one. */
    fun frame(): AudioFrame {
        fill = 0
        var sq = 0.0
        for (i in 0 until n) {
            val s = buf[i]
            sq += s * s
            re[i] = s * window[i]
            im[i] = 0f
        }
        fft(re, im)
        // Magnitudes as 0..1 on a 60 dB scale (a full-scale sine is about n/4).
        val ref = n / 4f
        var flux = 0f
        for (k in 1 until half) {
            val m = sqrt(re[k] * re[k] + im[k] * im[k]) / ref
            val db = 20 * log10(max(m, 1e-6f))
            val v = ((db + 60) / 60).coerceIn(0f, 1f)
            if (k in fluxBins) {
                val d = v - prev[k]
                // Bass counts more: that's where beats are.
                if (d > 0) flux += d * if (k in bassBins) 3f else 1f
            }
            re[k] = v
            prev[k] = v
        }
        val bands = FloatArray(bandCount) { b ->
            val r = ranges[b]
            var sum = 0f
            var top = 0f
            for (k in r) {
                sum += re[k]
                if (re[k] > top) top = re[k]
            }
            // Mostly the loudest bin, so narrow notes still show.
            (.6f * top + .4f * sum / (r.last - r.first + 1)).coerceIn(0f, 1f)
        }
        var bass = 0f
        for (k in bassBins) bass += re[k]
        bass /= bassBins.count()
        val rms = sqrt(sq / n)
        val level = ((20 * log10(max(rms, 1e-6)) + 50) / 50).toFloat().coerceIn(0f, 1f)
        val length = n.toDouble() / sampleRate
        val at = position
        position += length

        // A beat: flux well above its recent average, not too soon after the last one.
        var mean = 0f
        for (i in 0 until historyLen) mean += history[i]
        mean = if (historyLen > 0) mean / historyLen else 0f
        var varSum = 0f
        for (i in 0 until historyLen) varSum += (history[i] - mean) * (history[i] - mean)
        val sd = if (historyLen > 1) sqrt(varSum / historyLen) else 0f
        val beat = historyLen >= 8 && level > .15f && flux > mean + 1.4f * sd && flux > mean * 1.3f && flux > .5f &&
            (lastBeat < 0 || at - lastBeat >= .28)
        history[historyAt] = flux
        historyAt = (historyAt + 1) % history.size
        historyLen = min(historyLen + 1, history.size)
        if (beat) lastBeat = at
        return AudioFrame(at, length, bands, level, bass, beat)
    }

    companion object {
        /** In-place radix-2 FFT; the sizes must be the same power of two. */
        fun fft(re: FloatArray, im: FloatArray) {
            val n = re.size
            var j = 0
            for (i in 1 until n) {
                var bit = n shr 1
                while (j and bit != 0) {
                    j = j xor bit
                    bit = bit shr 1
                }
                j = j xor bit
                if (i < j) {
                    var t = re[i]; re[i] = re[j]; re[j] = t
                    t = im[i]; im[i] = im[j]; im[j] = t
                }
            }
            var len = 2
            while (len <= n) {
                val ang = -2 * PI / len
                val wr = cos(ang).toFloat()
                val wi = sin(ang).toFloat()
                var i = 0
                while (i < n) {
                    var cr = 1f
                    var ci = 0f
                    for (k in 0 until len / 2) {
                        val a = i + k
                        val b = a + len / 2
                        val xr = re[b] * cr - im[b] * ci
                        val xi = re[b] * ci + im[b] * cr
                        re[b] = re[a] - xr
                        im[b] = im[a] - xi
                        re[a] += xr
                        im[a] += xi
                        val nr = cr * wr - ci * wi
                        ci = cr * wi + ci * wr
                        cr = nr
                    }
                    i += len
                }
                len = len shl 1
            }
        }
    }
}
