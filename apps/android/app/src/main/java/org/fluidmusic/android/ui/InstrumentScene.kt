package org.fluidmusic.android.ui

import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.unit.dp
import org.fluidmusic.android.data.Envelope
import org.fluidmusic.android.data.Family
import org.fluidmusic.android.data.Mix
import org.fluidmusic.android.data.shapeReact
import org.fluidmusic.android.playback.AudioTap
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random

// Draws the instruments that are playing, each in its own way and moving with
// its own part of the sound:
//   drums    rings thrown out on every beat, sparks on snares and hi-hats
//   bass     a slow, heavy swell along the bottom
//   guitar   six strings that are plucked and ring out
//   keys     notes that light up and rise
//   synth    a neon grid with a skyline of the sound
//   strings  wide silky ribbons
//   winds    long streams of breath
//   bells    twinkling stars
//   voice    a glowing voice line across the middle
// Same as the desktop app's lib/instruments/scene.ts.

private const val N = AudioTap.BANDS
private const val TAU = 2 * PI.toFloat()
private const val STRINGS = 6
private const val KEYS = 28
private const val RING_LIFE = 1.5f
private const val NOTE_LIFE = 2.2f
private const val STAR_LIFE = 1.3f
private const val SPARK_LIFE = .7f

/** Which of the cover's colours each instrument takes, so neighbours differ. */
private fun colorOf(f: Family) = when (f) {
    Family.Drums, Family.Keys, Family.Voice -> 0
    Family.Bass, Family.Synth -> 1
    Family.Guitar, Family.Winds -> 2
    Family.Strings, Family.Bells -> 3
}

class InstrumentScene {
    private class Note(val key: Int, val at: Float)
    private class Star(val x: Float, val y: Float, val at: Float, val big: Float)
    private class Spark(val a: Float, val v: Float, val at: Float)

    /** How visible each instrument is now; moves towards what's playing. */
    private val shown = FloatArray(Family.entries.size)
    private val bands = FloatArray(N)
    private val envs = Array(N) { Envelope(.12f) }
    private val levelEnv = Envelope()
    private val bassEnv = Envelope()

    /** Each band's recent average, to notice a note starting in it. */
    private val usual = FloatArray(N)
    private val quietUntil = FloatArray(N)
    private var level = 0f
    private var bass = 0f
    private var t = 0f
    private var flow = 0f
    private var lastBeat = -10f
    private var nextBeat = 0f
    private val plucked = FloatArray(STRINGS) { -10f }
    private val pluckAt = FloatArray(STRINGS) { .3f }
    private val rings = ArrayList<Float>()
    private val notes = ArrayList<Note>()
    private val stars = ArrayList<Star>()
    private val sparks = ArrayList<Spark>()
    private val random = Random(7)
    private var colors: List<Color>? = null
    private var blend = BlendMode.SrcOver

    fun shown(f: Family) = shown[f.ordinal]

    /** Whether it has settled after a pause. */
    val still get() = level < .01f && bass < .01f && rings.isEmpty() && notes.isEmpty() && stars.isEmpty() && sparks.isEmpty()

    /**
     * Moves on by [dt] seconds with what's heard now ([sound]; null: nothing to
     * hear). [gain] is how strongly to follow it (see Reactivity.kt); 0 keeps a steady beat.
     */
    fun step(dt: Float, playing: Boolean, sound: AudioTap.Now?, mix: Mix, gain: Float, bpm: Float) {
        t += dt
        for (f in Family.entries) shown[f.ordinal] += ((mix[f] ?: 0f) - shown[f.ordinal]) * min(1f, dt * 1.2f)
        // Fast up, slower down, like a level meter.
        fun follow(cur: Float, to: Float) = cur + (to - cur) * min(1f, dt * (if (to > cur) 30f else 7f))
        when {
            playing && sound != null && gain > 0 -> {
                if (sound.beats > 0) beat()
                for (i in 0 until N) {
                    val v = sound.bands.getOrElse(i) { 0f }
                    val n = .4f * v + .6f * envs[i].next(v, dt)
                    // A note starts when a band jumps above its recent average.
                    if (n > usual[i] + .22f && t > quietUntil[i]) {
                        note(i)
                        quietUntil[i] = t + .18f
                    }
                    usual[i] += (n - usual[i]) * min(1f, dt * 5)
                    bands[i] = follow(bands[i], shapeReact(n, gain))
                }
                level = follow(level, shapeReact(levelEnv.next(sound.level, dt), gain))
                bass = follow(bass, shapeReact(bassEnv.next(sound.bass, dt), gain))
            }
            playing -> {
                // Nothing to hear: a steady beat, with a few notes on each.
                val len = 60 / bpm.coerceIn(50f, 200f) / 2
                if (t >= nextBeat) {
                    val half = (t / len).roundToInt() % 2 == 1
                    if (!half) beat()
                    repeat(3) { note((((if (half) .45f else .15f) + random.nextFloat() * .5f) * N).toInt()) }
                    nextBeat = t + len
                }
                for (i in 0 until N) bands[i] = follow(bands[i], .3f + .3f * abs(sin(t * 1.7f + i * 1.9f)) * (.5f + .5f * kick()))
                level = follow(level, .4f + .12f * sin(t * 1.3f))
                bass = follow(bass, .3f + .35f * kick())
            }
            else -> {
                for (i in 0 until N) bands[i] = follow(bands[i], 0f)
                level = follow(level, 0f)
                bass = follow(bass, 0f)
            }
        }
        flow += dt * (.12f + .9f * level)
        rings.removeAll { t - it >= RING_LIFE }
        notes.removeAll { t - it.at >= NOTE_LIFE }
        stars.removeAll { t - it.at >= STAR_LIFE }
        sparks.removeAll { t - it.at >= SPARK_LIFE }
    }

    private fun beat() {
        lastBeat = t
        if (shown(Family.Drums) > .05f && rings.size < 6) rings += t
    }

    /** A note starts in a band: whichever instruments play there show it. */
    private fun note(band: Int) {
        // Guitars live from about 80 Hz to 1.2 kHz: bands 5 to 22.
        if (shown(Family.Guitar) > .05f && band in 5..22) {
            val i = ((band - 5) * STRINGS / 18).coerceAtMost(STRINGS - 1)
            plucked[i] = t
            pluckAt[i] = .15f + .7f * random.nextFloat()
        }
        if (shown(Family.Keys) > .05f && band in 4..31 && notes.size < 40) notes += Note(band - 4, t)
        if (shown(Family.Bells) > .05f && band >= 18 && stars.size < 26) {
            stars += Star(.04f + .92f * random.nextFloat(), .06f + .6f * random.nextFloat(), t, .5f + random.nextFloat())
        }
        if (shown(Family.Drums) > .05f && band >= 28 && sparks.size < 70) {
            val a = random.nextFloat() * TAU
            repeat(3) { sparks += Spark(a + (random.nextFloat() - .5f) * .5f, .6f + .8f * random.nextFloat(), t) }
        }
    }

    /** 1 on a beat, fading over about a quarter of a second. */
    private fun kick() = exp(-(t - lastBeat) * 7f)

    /** Average of the bands between two fractions of the range. */
    private fun avg(a: Float, b: Float): Float {
        val x = (a * N).toInt().coerceIn(0, N - 1)
        val y = max(x + 1, (b * N).toInt())
        var s = 0f
        for (i in x until y) s += bands[i]
        return s / (y - x)
    }

    /** Draws the moment. [to] are four colours; a change of song blends from the last ones. */
    fun draw(d: DrawScope, to: List<Color>, light: Boolean, dt: Float) {
        colors = colors?.mapIndexed { i, c -> lerp(c, to[i], min(1f, dt * 2.5f)) } ?: to
        // Light adds up on a dark page, like stage lights; on a light page it would vanish.
        blend = if (light) BlendMode.SrcOver else BlendMode.Plus
        fun on(f: Family, draw: DrawScope.(Float) -> Unit) = shown(f).let { if (it > .02f) d.draw(it) }
        on(Family.Synth) { synth(it) }
        on(Family.Strings) { ribbons(it) }
        on(Family.Bass) { swell(it) }
        on(Family.Winds) { breath(it) }
        on(Family.Drums) { drums(it) }
        on(Family.Keys) { keys(it) }
        on(Family.Guitar) { guitar(it) }
        on(Family.Voice) { voice(it) }
        on(Family.Bells) { bells(it) }
    }

    private fun paint(f: Family, alpha: Float, shift: Int = 0) = colors!![(colorOf(f) + shift) % 4].copy(alpha = alpha.coerceIn(0f, 1f))

    private fun DrawScope.stroke(p: Path, brush: Brush, width: Float) =
        drawPath(p, brush, style = Stroke(width, cap = StrokeCap.Round, join = StrokeJoin.Round), blendMode = blend)

    private fun DrawScope.stroke(p: Path, color: Color, width: Float, dash: PathEffect? = null) =
        drawPath(p, color, style = Stroke(width, cap = StrokeCap.Round, join = StrokeJoin.Round, pathEffect = dash), blendMode = blend)

    /** A line with a soft glow around it. [width] is in dp. */
    private fun DrawScope.glow(p: Path, f: Family, width: Float, alpha: Float, shift: Int = 0, dash: PathEffect? = null) {
        stroke(p, paint(f, alpha * .16f, shift), width.dp.toPx() * 5, dash)
        stroke(p, paint(f, alpha, shift), width.dp.toPx(), dash)
    }

    /** A path through `n + 1` points, [x] and [y] given each step from 0 to n. */
    private inline fun line(n: Int, into: Path = Path(), x: (Int) -> Float, y: (Int) -> Float): Path {
        for (i in 0..n) if (i == 0 && into.isEmpty) into.moveTo(x(i), y(i)) else into.lineTo(x(i), y(i))
        return into
    }

    private fun DrawScope.ribbons(on: Float) {
        val w = size.width
        val h = size.height
        for (r in 0 until 3) {
            val e = avg(.25f + r * .17f, .42f + r * .17f)
            val mid = h * (.2f + r * .15f)
            val amp = h * (.05f + .11f * e)
            val thick = h * (.05f + .1f * e)
            val p = flow * (1.1f + r * .35f) * (if (r == 1) -1 else 1) + r * 2
            fun y(x: Float, off: Float) = mid + amp * sin(x * 4.2f + p + off) + amp * .5f * sin(x * 9 - p * .7f + off * 2)
            val a = on * (.16f + .3f * e)
            val fill = Brush.horizontalGradient(
                0f to paint(Family.Strings, 0f, r), .3f to paint(Family.Strings, a, r),
                .7f to paint(Family.Strings, a, r + 1), 1f to paint(Family.Strings, 0f, r + 1),
            )
            val edge = line(48, x = { w * it / 48 }, y = { y(it / 48f, 0f) - thick / 2 })
            stroke(edge, fill, 2.dp.toPx())
            line(48, edge, x = { w * (48 - it) / 48 }, y = { val i = 48 - it; y(i / 48f, .7f) + thick * (.5f + .5f * sin(i / 9f + p)) })
            drawPath(edge, fill, blendMode = blend)
        }
    }

    private fun DrawScope.synth(on: Float) {
        val w = size.width
        val h = size.height
        val u = size.minDimension
        val horizon = h * .66f
        val deep = h - horizon
        val thin = 1.5f.dp.toPx()
        // The floor: lines that run towards you, faster when it's loud.
        val run = (flow * 1.6f) % 1
        for (i in 0 until 9) {
            val z = (i + run) / 9
            val y = horizon + deep * z * z
            drawLine(paint(Family.Synth, on * z * (.5f + .4f * kick())), Offset(0f, y), Offset(w, y), thin, blendMode = blend)
        }
        val fade = Brush.verticalGradient(listOf(paint(Family.Synth, 0f), paint(Family.Synth, on * .55f)), horizon, h)
        for (i in -10..10) drawLine(fade, Offset(w / 2 + i * w * .035f, horizon), Offset(w / 2 + i * w * .16f, h), thin, blendMode = blend)
        // The skyline: the sound itself, low in the middle and high at the sides.
        fun top(i: Int) = horizon - u * .34f * bands[min(N - 1, abs(i))].pow(1.6f) * (1 - abs(i) / (N * 1.15f))
        val step = w * .55f / N
        val sky = Path()
        for (i in -N..N) {
            val x = w / 2 + i * step
            if (i == -N) sky.moveTo(x, top(i)) else sky.lineTo(x, top(i))
            sky.lineTo(x + step, top(i))
        }
        glow(sky, Family.Synth, 2f, on * .85f, 1)
        sky.lineTo(w * 1.1f, horizon)
        sky.lineTo(-w * .1f, horizon)
        drawPath(sky, Brush.verticalGradient(listOf(paint(Family.Synth, on * .3f, 1), paint(Family.Synth, 0f, 1)), horizon - u * .34f, horizon), blendMode = blend)
    }

    private fun DrawScope.swell(on: Float) {
        val w = size.width
        val h = size.height
        for (r in 0 until 2) {
            val rise = h * (.07f + .2f * bass * (1 - r * .3f)) * (.5f + .5f * on)
            val p = flow * (if (r == 1) -1.7f else 1.3f) + r
            fun y(x: Float) = h - rise * (.75f + .25f * sin(x * 5 + p) + .15f * sin(x * 11 - p * 1.4f))
            val wave = line(40, x = { w * it / 40 }, y = { y(it / 40f) })
            stroke(wave, paint(Family.Bass, on * (.7f - r * .3f), r), (2 + 3 * bass).dp.toPx())
            wave.lineTo(w, h)
            wave.lineTo(0f, h)
            drawPath(wave, Brush.verticalGradient(listOf(paint(Family.Bass, on * (.42f - r * .12f), r), paint(Family.Bass, on * .1f, r)), h - rise * 1.2f, h), blendMode = blend)
        }
    }

    private fun DrawScope.breath(on: Float) {
        val w = size.width
        val h = size.height
        val u = size.minDimension
        val e = avg(.35f, .75f)
        for (r in 0 until 7) {
            val start = h * (.72f - r * .02f)
            val end = h * (.08f + r * .115f)
            val path = line(36, x = { w * it / 36 }, y = {
                val x = it / 36f
                val open = x * x * (3 - 2 * x)
                start + (end - start) * open + h * (.012f + .04f * e) * sin(x * 7 - flow * 4 + r) * x
            })
            // Each stream is a long packet of air travelling along its path.
            val packet = u * (.25f + .35f * e)
            val gap = u * (.3f + .05f * r)
            val dash = PathEffect.dashPathEffect(floatArrayOf(packet, gap), -(flow * u * (.55f + .07f * r) + r * u * .21f))
            glow(path, Family.Winds, 1.5f + 2.5f * e, on * (.3f + .55f * e), r % 2, dash)
        }
    }

    private fun DrawScope.drums(on: Float) {
        val u = size.minDimension
        val c = center
        val far = hypot(size.width, size.height) * .5f
        for (at in rings) {
            val p = ((t - at) / RING_LIFE).coerceIn(0f, 1f)
            val r = u * .12f + (far - u * .12f) * (1 - (1 - p).pow(2.2f))
            val fade = (1 - p).pow(1.5f) * on
            drawCircle(Brush.radialGradient(.72f to paint(Family.Drums, 0f), 1f to paint(Family.Drums, fade * .3f), center = c, radius = r), r, c, blendMode = blend)
            drawCircle(paint(Family.Drums, fade * .8f), r, c, style = Stroke((2 + 7 * (1 - p)).dp.toPx()), blendMode = blend)
        }
        for (s in sparks) {
            val p = ((t - s.at) / SPARK_LIFE).coerceIn(0f, 1f)
            val r = u * (.3f + .55f * s.v * (1 - (1 - p) * (1 - p)))
            val len = u * .05f * (1 - p)
            val way = Offset(cos(s.a), sin(s.a))
            drawLine(paint(Family.Drums, on * (1 - p), 1), c + way * r, c + way * (r + len), (3 * (1 - p) + .5f).dp.toPx(), StrokeCap.Round, blendMode = blend)
        }
    }

    private fun DrawScope.keys(on: Float) {
        val h = size.height
        val kw = size.width / KEYS
        val base = h * .965f
        val lit = FloatArray(KEYS)
        for (n in notes) {
            val age = t - n.at
            val p = (age / NOTE_LIFE).coerceIn(0f, 1f)
            lit[n.key] = max(lit[n.key], 1 - age * 2.5f)
            val y = base - h * .75f * p
            val len = h * (.05f + .05f * (1 - n.key / KEYS.toFloat()))
            val fill = Brush.verticalGradient(listOf(paint(Family.Keys, on * .85f * (1 - p), n.key % 3), paint(Family.Keys, 0f, n.key % 3)), y - len, y + len * .6f)
            drawRoundRect(fill, Offset(n.key * kw + kw * .18f, y - len), Size(kw * .64f, len * 1.6f), CornerRadius(kw * .2f), blendMode = blend)
        }
        for (i in 0 until KEYS) {
            drawRoundRect(paint(Family.Keys, on * (.14f + .8f * lit[i])), Offset(i * kw + kw * .08f, base), Size(kw * .84f, h * .05f), CornerRadius(4.dp.toPx()), blendMode = blend)
        }
    }

    private fun DrawScope.guitar(on: Float) {
        val w = size.width
        val h = size.height
        val u = size.minDimension
        for (s in 0 until STRINGS) {
            val age = t - plucked[s]
            val ring = exp(-age * 2.4f)
            val amp = u * (.004f + .045f * ring) * (if (level > .02f) 1f else ring)
            val y0 = h * (.26f + s * .085f)
            val shake = sin(t * (34 + s * 7))
            val path = line(60, x = { w * it / 60 }, y = {
                val x = it / 60f
                // Bent most where it was plucked, spreading into a hum along the string.
                val off = (x - pluckAt[s]) / (.08f + age * .5f)
                val hum = sin(PI.toFloat() * x) * sin(PI.toFloat() * x * (3 + s) + .6f)
                y0 - h * .07f * x + amp * shake * (exp(-off * off) * max(0f, 1 - age * 1.5f) + .55f * hum)
            })
            glow(path, Family.Guitar, 1.2f + (STRINGS - s) * .45f, on * (.28f + .72f * ring), s % 2)
        }
    }

    private fun DrawScope.voice(on: Float) {
        val w = size.width
        val h = size.height
        // Voices sit from about 200 Hz to 4 kHz.
        val e = avg(.28f, .76f)
        for (r in 2 downTo 0) {
            fun side(sign: Int, i: Int): Float {
                val x = i / 80f
                val from = abs(x - .5f) * 2
                val band = bands[min(N - 1, 11 + (from * 19).toInt())]
                val hill = max(0f, cos(from * PI.toFloat() / 2)).pow(1.5f)
                val ripple = .6f + .4f * sin(x * (16 + r * 5) + flow * (6 + r * 2) * (if (r == 1) -1 else 1))
                return h * .5f + sign * h * (.012f + (.1f + .06f * r) * (.35f * e + .65f * band) * ripple) * hill
            }
            val shape = line(80, x = { w * it / 80 }, y = { side(-1, it) })
            line(80, shape, x = { w * (80 - it) / 80 }, y = { side(1, 80 - it) })
            val a = on * (.36f - r * .1f) * (.45f + .75f * e)
            drawPath(shape, Brush.horizontalGradient(listOf(paint(Family.Voice, 0f, r), paint(Family.Voice, a, r), paint(Family.Voice, 0f, r))), blendMode = blend)
        }
    }

    private fun DrawScope.bells(on: Float) {
        val u = size.minDimension
        for (s in stars) {
            val p = ((t - s.at) / STAR_LIFE).coerceIn(0f, 1f)
            val glow = min(1f, p * 12) * (1 - p).pow(1.6f) * on
            val r = u * .045f * s.big * (.6f + .6f * p)
            val c = Offset(s.x * size.width, s.y * size.height)
            drawCircle(Brush.radialGradient(listOf(paint(Family.Bells, glow * .6f), paint(Family.Bells, 0f)), c, r * 1.5f), r * 1.5f, c, blendMode = blend)
            fun corner(i: Int): Offset {
                val a = i / 8f * TAU + .2f * p
                return c + Offset(cos(a), sin(a)) * (if (i % 2 == 1) r * .16f else r)
            }
            drawPath(line(7, x = { corner(it).x }, y = { corner(it).y }), paint(Family.Bells, glow, 1), blendMode = blend)
        }
    }
}
