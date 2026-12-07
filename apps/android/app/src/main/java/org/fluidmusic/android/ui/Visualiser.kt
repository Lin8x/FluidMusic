package org.fluidmusic.android.ui

import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.sin

// The Now playing visuals from the mockup: Waves, Bars, Pulse and Orbit.
// Android doesn't capture the audio (no recording permission), so they move
// to a steady beat while music plays and hold still when it's paused. Calm
// mode and the system's "Remove animations" turn them off.

private const val BARS = 40

/** Deterministic resting heights, offsets and opacities for the bars (like the web app). */
private val barShape = List(BARS) { i ->
    val h = ((i + 7) * 2654435761L) and 0xffffffffL
    Triple(0.30f + (h % 70) / 100f, (h % 1000) / 1000f * 1.2f, 0.55f + (h % 45) / 100f)
}

/** Whether visuals may move: not in calm mode and not with animations turned off. */
@Composable
fun motionAllowed(): Boolean {
    val ctx = LocalContext.current
    val app = LocalApp.current
    val scale = remember { runCatching { Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) }.getOrDefault(1f) }
    return !app.settings.calm && scale > 0f
}

@Composable
fun Visualiser(style: String, playing: Boolean, color: Color, modifier: Modifier = Modifier, bpm: Float = 100f) {
    if (style == "Off" || !motionAllowed()) return
    // Seconds of beat time; only moves while playing.
    var t by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(playing) {
        if (!playing) return@LaunchedEffect
        var last = 0L
        while (true) {
            withFrameNanos { now ->
                if (last != 0L) t += (now - last) / 1e9f
                last = now
            }
        }
    }
    val beat = 60f / bpm.coerceIn(50f, 200f)
    Canvas(modifier) {
        val w = size.width
        val h = size.height
        when (style) {
            "Waves" -> {
                val waves = listOf(Triple(.25f, .30f, 1f), Triple(.25f, .20f, 1.6f), Triple(.125f, .12f, .7f))
                waves.forEachIndexed { k, (period, amp, speed) ->
                    val p = Path()
                    val shift = (t / (beat * 8 * speed)) * 2 * PI.toFloat()
                    var x = 0f
                    while (x <= w) {
                        val y = h / 2 + amp * h * sin(2 * PI.toFloat() * (x / w) / period / 4 + shift + k * .5f)
                        if (x == 0f) p.moveTo(x, y) else p.lineTo(x, y)
                        x += w / 120
                    }
                    drawPath(p, color.copy(alpha = listOf(.55f, .35f, .25f)[k]), style = Stroke(width = 3f + 2f * (2 - k)))
                }
            }
            "Bars" -> {
                val bw = w / BARS
                barShape.forEachIndexed { i, (rest, delay, op) ->
                    val phase = ((t + delay) / beat) * PI.toFloat()
                    val v = rest * (.35f + .65f * abs(sin(phase)))
                    val bh = v * h * .9f
                    drawRect(color.copy(alpha = op * .8f), Offset(i * bw + bw * .15f, h - bh), Size(bw * .7f, bh))
                }
            }
            "Pulse" -> {
                val c = Offset(w / 2, h / 2)
                val maxR = minOf(w, h) / 2
                for (i in 0 until 4) {
                    val p = (((t / beat) + i) % 4f) / 4f
                    drawCircle(color.copy(alpha = (1 - p) * .6f), radius = maxR * (.2f + .8f * p), center = c, style = Stroke(width = 4f))
                }
                val k = .5f + .5f * cos((t / beat) * 2 * PI.toFloat())
                drawCircle(color.copy(alpha = .35f + .3f * k), radius = maxR * (.14f + .04f * k), center = c)
            }
            "Orbit" -> {
                val c = Offset(w / 2, h / 2)
                val r = minOf(w, h) * .38f
                val spin = (t / (beat * 16)) * 2 * PI.toFloat()
                drawCircle(color.copy(alpha = .18f), radius = r, center = c, style = Stroke(width = 2f))
                for (i in 0 until 12) {
                    val a = i / 12f * 2 * PI.toFloat() + spin
                    val s = 3f + (i % 3) * 2f
                    val pulse = 1f + .25f * sin((t / beat) * PI.toFloat() + i)
                    drawCircle(color.copy(alpha = .75f), radius = s * pulse * density / 2f, center = Offset(c.x + r * cos(a), c.y + r * sin(a)))
                }
            }
        }
    }
}
