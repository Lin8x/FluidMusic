package org.fluidmusic.android.data

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

// Hears which instruments are in a moment of sound. This runs YAMNet, a small
// neural network by Google trained on two million clips (packed by
// scripts/instruments-model.py), on this device: no sound leaves it.
// Same as the desktop app's lib/instruments/model.ts.

/** The model's classes start here in AudioSet's list (24 is Singing). */
const val FIRST_CLASS = 24
const val INSTRUMENT_CLASSES = 253

/** The sample rate the model listens at. */
private const val RATE = 16000
private const val WINDOW = 400
private const val HOP = 160
private const val FFT = 512
private const val MELS = 64

/** Frames in one listen: about two thirds of a second. */
private const val FRAMES = 64

/** How loud (RMS) sound is made before it's listened to: like most mastered music. */
private const val LOUDNESS = .15f

/** Seconds of sound one listen needs. */
const val LISTEN_SECONDS = ((FRAMES - 1) * HOP + WINDOW) / RATE.toDouble()

/** Output channels and stride of each depthwise + pointwise pair after the first layer. */
private val PAIRS = listOf(
    64 to 1, 128 to 2, 128 to 1, 256 to 2, 256 to 1, 512 to 2, 512 to 1,
    512 to 1, 512 to 1, 512 to 1, 512 to 1, 1024 to 2, 1024 to 1,
)

/** Resamples to 16 kHz with a windowed sinc, so higher sounds don't fold back into lower ones. */
fun resampleForModel(x: FloatArray, rate: Int): FloatArray {
    if (rate == RATE) return x.copyOf()
    val step = rate.toDouble() / RATE
    val cut = min(1.0, 1 / step) * .95
    val half = ceil(8 / cut)
    return FloatArray((x.size / step).toInt()) { i ->
        val at = i * step
        val from = max(0, ceil(at - half).toInt())
        val to = min(x.size - 1, floor(at + half).toInt())
        var sum = 0.0
        var norm = 0.0
        for (k in from..to) {
            val d = k - at
            val s = if (d == 0.0) 1.0 else sin(PI * d * cut) / (PI * d * cut)
            val w = s * (.5 + .5 * cos(PI * d / (half + 1)))
            sum += x[k] * w
            norm += w
        }
        (sum / norm).toFloat()
    }
}

class InstrumentModel(file: ByteArray) {
    private class Layer(val w: FloatArray, val bias: FloatArray)
    private class Pair3(val deep: Layer, val point: Layer, val stride: Int)

    /** An image of height × width × channels. */
    private class Grid(val h: Int, val w: Int, val c: Int, val d: FloatArray = FloatArray(h * w * c))

    private val first: Layer
    private val pairs: List<Pair3>
    private val head: Layer
    private val hann = FloatArray(WINDOW) { (.5 - .5 * cos(2 * PI * it / WINDOW)).toFloat() }
    private val bins = FFT / 2 + 1
    private val melWeights = FloatArray(MELS * bins)

    /** Reads the packed file (see scripts/instruments-model.py for its layout). */
    init {
        require(file.size > 4 && String(file, 0, 4, Charsets.US_ASCII) == "FMI1") { "not an instrument model" }
        val shapes = ArrayList<Pair<Int, Int>>()
        shapes += 9 to 32
        var c = 32
        for ((out, _) in PAIRS) {
            shapes += 9 to c
            shapes += c to out
            c = out
        }
        shapes += c to INSTRUMENT_CLASSES
        val floats = ByteBuffer.wrap(file).order(ByteOrder.LITTLE_ENDIAN)
        floats.position(4)
        var at = 4 + shapes.sumOf { it.second * 8 }
        val layers = shapes.map { (inputs, out) ->
            val scale = FloatArray(out) { floats.float }
            val bias = FloatArray(out) { floats.float }
            val w = FloatArray(inputs * out) { file[at + it] * scale[it % out] }
            at += w.size
            Layer(w, bias)
        }
        first = layers.first()
        pairs = PAIRS.mapIndexed { i, (_, stride) -> Pair3(layers[1 + i * 2], layers[2 + i * 2], stride) }
        head = layers.last()

        fun mel(hz: Double) = 1127 * ln(1 + hz / 700)
        val lo = mel(125.0)
        val gap = (mel(7500.0) - lo) / (MELS + 1)
        for (b in 1 until bins) {
            val m = mel(b * RATE.toDouble() / FFT)
            for (i in 0 until MELS) {
                val left = lo + i * gap
                melWeights[i * bins + b] = max(0.0, min((m - left) / gap, (left + 2 * gap - m) / gap)).toFloat()
            }
        }
    }

    /**
     * How sure the model is of each class (0..1), for up to [LISTEN_SECONDS] of
     * mono sound at [rate]. Null when there's too little to go on, or silence.
     */
    fun listen(samples: FloatArray, rate: Int): FloatArray? {
        val x = resampleForModel(samples, rate)
        if (x.size < WINDOW) return null
        val frames = min(FRAMES, 1 + (x.size - WINDOW) / HOP)
        if (frames < 32) return null
        // The same loudness whatever the volume is set to.
        var power = 0.0
        for (v in x) power += v * v
        val loud = sqrt(power / x.size).toFloat()
        if (loud < 1e-4f) return null
        for (i in x.indices) x[i] *= LOUDNESS / loud

        var g = conv(spectrogram(x, frames))
        for (p in pairs) g = point(deep(g, p.deep, p.stride), p.point)
        val mean = FloatArray(g.c)
        for (i in g.d.indices) mean[i % g.c] += g.d[i]
        val out = head.bias.copyOf()
        for (i in 0 until g.c) {
            val v = mean[i] / (g.h * g.w)
            for (o in out.indices) out[o] += v * head.w[i * INSTRUMENT_CLASSES + o]
        }
        for (o in out.indices) out[o] = 1 / (1 + exp(-out[o]))
        return out
    }

    private fun spectrogram(x: FloatArray, frames: Int): Grid {
        val g = Grid(frames, MELS, 1)
        val re = FloatArray(FFT)
        val im = FloatArray(FFT)
        for (f in 0 until frames) {
            re.fill(0f)
            im.fill(0f)
            for (i in 0 until WINDOW) re[i] = x[f * HOP + i] * hann[i]
            AudioAnalyser.fft(re, im)
            for (b in 0 until bins) re[b] = hypot(re[b], im[b])
            for (m in 0 until MELS) {
                var s = 0f
                for (b in 1 until bins) s += re[b] * melWeights[m * bins + b]
                g.d[f * MELS + m] = ln(s + .001f)
            }
        }
        return g
    }

    private fun sized(g: Grid, stride: Int, c: Int) = Grid((g.h + stride - 1) / stride, (g.w + stride - 1) / stride, c)

    /** Padding before the first row or column, so the output covers the whole input. */
    private fun before(n: Int, stride: Int) = max(0, ((n + stride - 1) / stride - 1) * stride + 3 - n) / 2

    /** The first layer: 3×3 over the spectrogram, every other step. */
    private fun conv(g: Grid): Grid {
        val w = first.w
        val c = first.bias.size
        val o = sized(g, 2, c)
        val top = before(g.h, 2)
        val left = before(g.w, 2)
        for (y in 0 until o.h) for (x in 0 until o.w) {
            val at = (y * o.w + x) * c
            first.bias.copyInto(o.d, at)
            for (j in 0 until 9) {
                val sy = y * 2 - top + j / 3
                val sx = x * 2 - left + j % 3
                if (sy < 0 || sx < 0 || sy >= g.h || sx >= g.w) continue
                val v = g.d[sy * g.w + sx]
                for (k in 0 until c) o.d[at + k] += v * w[j * c + k]
            }
            for (k in at until at + c) if (o.d[k] < 0) o.d[k] = 0f
        }
        return o
    }

    /** 3×3 over each channel on its own. */
    private fun deep(g: Grid, l: Layer, stride: Int): Grid {
        val w = l.w
        val c = g.c
        val o = sized(g, stride, c)
        val top = before(g.h, stride)
        val left = before(g.w, stride)
        val src = g.d
        val dst = o.d
        for (y in 0 until o.h) for (x in 0 until o.w) {
            val at = (y * o.w + x) * c
            l.bias.copyInto(dst, at)
            for (j in 0 until 9) {
                val sy = y * stride - top + j / 3
                val sx = x * stride - left + j % 3
                if (sy < 0 || sx < 0 || sy >= g.h || sx >= g.w) continue
                val from = (sy * g.w + sx) * c
                val i = j * c
                for (k in 0 until c) dst[at + k] += src[from + k] * w[i + k]
            }
            for (k in at until at + c) if (dst[k] < 0) dst[k] = 0f
        }
        return o
    }

    /** Mixes the channels at each point. */
    private fun point(g: Grid, l: Layer): Grid {
        val w = l.w
        val c = l.bias.size
        val o = sized(g, 1, c)
        val row = FloatArray(c)
        for (p in 0 until g.h * g.w) {
            l.bias.copyInto(row)
            for (i in 0 until g.c) {
                val v = g.d[p * g.c + i]
                if (v == 0f) continue
                val j = i * c
                for (k in 0 until c) row[k] += v * w[j + k]
            }
            val at = p * c
            for (k in 0 until c) o.d[at + k] = if (row[k] > 0) row[k] else 0f
        }
        return o
    }
}
