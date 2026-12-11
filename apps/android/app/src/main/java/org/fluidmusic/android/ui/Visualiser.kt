package org.fluidmusic.android.ui

import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.SongVisuals
import org.fluidmusic.android.data.VISUAL_CHOICES
import org.fluidmusic.android.data.Envelope
import org.fluidmusic.android.data.reactGain
import org.fluidmusic.android.data.shapeReact
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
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
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.fluidmusic.android.R
import org.fluidmusic.android.data.SoundCharacter
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.resolveVisual
import org.fluidmusic.android.playback.AudioTap
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

// The Now playing visuals: Waves, Bars, Pulse and Orbit. They hear the song
// itself (AudioTap, the sound on its way to the speaker): bars follow the
// frequencies, rings go out on each beat, waves swell with the loudness and
// the orbit spins faster when the song gets busy. With nothing to hear
// (playing on another device, or before the sound starts) they fall back to
// a steady beat. Calm mode and the system's "Remove animations" turn them off.

private const val BARS = AudioTap.BANDS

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

/**
 * The visual to show for [t] now: its own choice, else the setting, with
 * Auto worked out from its genre and, as it plays, its sound.
 */
@Composable
fun visualFor(t: Track?, songChoice: String?, setting: String): String {
    var sound by remember(t?.id) { mutableStateOf<SoundCharacter?>(null) }
    val needsSound = (songChoice ?: setting).equals("Auto", ignoreCase = true)
    // Auto settles once there's enough of the song to go on, then stays put.
    LaunchedEffect(t?.id, needsSound) {
        if (!needsSound) return@LaunchedEffect
        while (true) {
            val c = AudioTap.character()
            if (c != null && c.seconds >= 10) {
                sound = c
                return@LaunchedEffect
            }
            delay(1000)
        }
    }
    return resolveVisual(songChoice, setting, t?.genre, sound)
}

/** What a visual looks like right now; changed every frame. */
private class VisState {
    val bands = FloatArray(BARS)
    var level = 0f
    var bass = 0f
    /** Seconds since it started. */
    var t = 0f
    var lastBeat = -10f
    val rings = ArrayList<Float>()
    var phase = 0f
    var spin = 0f
    var nextFakeBeat = 0f
    /** How strongly to follow the music (see Reactivity.kt); 0 keeps a steady beat. */
    var gain = 1.2f
    private val levelEnv = Envelope()
    private val bassEnv = Envelope()
    private val bandEnv = Array(BARS) { Envelope(.12f) }

    /** Whether it has settled after a pause. */
    val still get() = level < .01f && bass < .01f && bands.all { it < .02f } && rings.isEmpty()

    fun step(dt: Float, playing: Boolean, bpm: Float) {
        t += dt
        val heard = if (playing && gain > 0f) AudioTap.read() else null
        // Fast up, slower down, like a level meter.
        fun follow(cur: Float, to: Float) = if (to > cur) cur + (to - cur) * min(1f, dt * 30) else cur + (to - cur) * min(1f, dt * 7)
        when {
            heard != null -> {
                // Measured against the song's own recent range, so loud masters still move.
                for (i in 0 until BARS) {
                    val v = heard.bands.getOrElse(i) { 0f }
                    bands[i] = follow(bands[i], shapeReact(.5f * v + .5f * bandEnv[i].next(v, dt), gain))
                }
                level = follow(level, shapeReact(levelEnv.next(heard.level, dt), gain))
                bass = follow(bass, shapeReact(bassEnv.next(heard.bass, dt), gain))
                if (heard.beats > 0) beat()
            }
            playing -> {
                // Nothing to hear: a steady beat, as before.
                val beatLen = 60f / bpm.coerceIn(50f, 200f)
                if (t >= nextFakeBeat) {
                    beat()
                    nextFakeBeat = t + beatLen
                }
                barShape.forEachIndexed { i, (rest, off, _) ->
                    bands[i] = follow(bands[i], rest * (.35f + .65f * abs(sin(((t + off) / beatLen) * PI.toFloat()))))
                }
                level = follow(level, .45f + .15f * sin(t / beatLen * PI.toFloat()))
                bass = follow(bass, .5f * kick())
            }
            else -> {
                for (i in 0 until BARS) bands[i] = follow(bands[i], 0f)
                level = follow(level, 0f)
                bass = follow(bass, 0f)
            }
        }
        // Waves flow and the orbit spins faster when the song is louder.
        phase += dt * (.15f + 1.1f * level) * 2 * PI.toFloat() / 3f
        spin += dt * (.05f + .5f * level + .6f * kick()) * 2 * PI.toFloat() / 4f
        rings.removeAll { t - it > RING_LIFE }
    }

    fun beat() {
        lastBeat = t
        rings += t
        if (rings.size > 8) rings.removeAt(0)
    }

    /** 1 on a beat, fading over about a quarter of a second. */
    fun kick() = exp(-(t - lastBeat) * 7f)

    /** Average of the bands from [a] to [b] (fractions of the range). */
    fun avg(a: Float, b: Float): Float {
        val x = (a * BARS).toInt().coerceIn(0, BARS - 1)
        val y = max(x + 1, (b * BARS).toInt().coerceIn(1, BARS))
        var s = 0f
        for (i in x until y) s += bands[i]
        return s / (y - x)
    }

    companion object {
        const val RING_LIFE = 1.6f
    }
}

@Composable
fun Visualiser(style: String, playing: Boolean, color: Color, modifier: Modifier = Modifier, bpm: Float = 100f) {
    if (style == "Off" || style == "Auto" || !motionAllowed()) return
    val st = remember { VisState() }
    st.gain = reactGain(LocalApp.current.settings.visualReact)
    var frame by remember { mutableIntStateOf(0) }
    LaunchedEffect(playing, style) {
        var last = 0L
        // Runs while playing, and after a pause until everything has settled.
        while (playing || !st.still) {
            withFrameNanos { now ->
                val dt = if (last == 0L) 0f else ((now - last) / 1e9f).coerceAtMost(.1f)
                last = now
                st.step(dt, playing, bpm)
                frame++
            }
        }
    }
    Canvas(modifier) {
        if (frame < 0) return@Canvas // read so it redraws every frame
        val w = size.width
        val h = size.height
        val kick = st.kick()
        when (style) {
            "Waves" -> {
                // Low, middle and high parts of the sound each get a wave.
                val parts = listOf(Triple(st.avg(0f, .3f), .30f, 1f), Triple(st.avg(.3f, .65f), .22f, 1.6f), Triple(st.avg(.65f, 1f), .14f, 2.3f))
                parts.forEachIndexed { k, (energy, amp, freq) ->
                    val a = amp * h * (.08f + .9f * energy * energy + .25f * kick * (if (k == 0) 1f else .4f))
                    val p = Path()
                    val shift = st.phase * (1f + k * .35f) * (if (k == 1) -1f else 1f)
                    var x = 0f
                    while (x <= w) {
                        val u = x / w
                        val y = h / 2 + a * sin(2 * PI.toFloat() * u * freq + shift + k * .9f) * (.6f + .4f * sin(PI.toFloat() * u))
                        if (x == 0f) p.moveTo(x, y) else p.lineTo(x, y)
                        x += w / 120
                    }
                    drawPath(p, color.copy(alpha = listOf(.6f, .4f, .28f)[k]), style = Stroke(width = (3f + 2f * (2 - k)) * (1f + .6f * kick)))
                }
            }
            "Bars" -> {
                val bw = w / BARS
                st.bands.forEachIndexed { i, v ->
                    val bh = (.04f + .96f * v * v) * h * .92f
                    drawRect(color.copy(alpha = barShape[i].third * .85f), Offset(i * bw + bw * .15f, h - bh), Size(bw * .7f, bh))
                }
            }
            "Pulse" -> {
                val c = Offset(w / 2, h / 2)
                val maxR = minOf(w, h) / 2
                // A ring goes out on every beat; louder songs throw thicker rings.
                st.rings.forEach { born ->
                    val p = ((st.t - born) / VisState.RING_LIFE).coerceIn(0f, 1f)
                    drawCircle(color.copy(alpha = (1 - p) * .65f), radius = maxR * (.18f + .82f * p), center = c, style = Stroke(width = 3f + 6f * st.level * (1 - p)))
                }
                val core = .12f + .14f * st.bass + .06f * kick
                drawCircle(color.copy(alpha = .3f + .4f * max(st.bass, kick)), radius = maxR * core, center = c)
            }
            "Orbit" -> {
                val c = Offset(w / 2, h / 2)
                val r = minOf(w, h) * (.34f + .05f * kick + .04f * st.bass)
                drawCircle(color.copy(alpha = .15f + .2f * st.level), radius = r, center = c, style = Stroke(width = 2f))
                for (i in 0 until 12) {
                    val a = i / 12f * 2 * PI.toFloat() + st.spin
                    // Each dot follows its own part of the sound, low to high round the circle.
                    val e = st.avg(i / 12f, (i + 1) / 12f)
                    val s = (3f + (i % 3) * 2f) * (.7f + 1.3f * e)
                    val out = r * (1f + .12f * e)
                    drawCircle(color.copy(alpha = .5f + .45f * e), radius = s * density / 2f, center = Offset(c.x + out * cos(a), c.y + out * sin(a)))
                }
            }
        }
    }
}

/** The visual's name on screen. */
@Composable
fun visualName(style: String) = when (style) {
    "Auto" -> stringResource(R.string.visual_auto)
    "Waves" -> stringResource(R.string.visual_waves)
    "Bars" -> stringResource(R.string.visual_bars)
    "Pulse" -> stringResource(R.string.visual_pulse)
    "Orbit" -> stringResource(R.string.visual_orbit)
    else -> stringResource(R.string.visual_off)
}

/** A row of visuals to pick from (wraps on narrow screens). [value] null: none picked. */
@Composable
fun VisualChoices(options: List<String>, value: String?, label: @Composable (String) -> String = { visualName(it) }, onPick: (String) -> Unit) {
    val pal = P.pal
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        options.forEach { o ->
            val on = o == value
            Box(
                Modifier.tappable(RoundedCornerShape(8.dp)) { onPick(o) }
                    .background(if (on) pal.accent.color() else pal.ctl.color(), RoundedCornerShape(8.dp))
                    .padding(horizontal = 12.dp, vertical = 7.dp),
            ) { T(label(o), 13.sp, FontWeight.SemiBold, if (on) Color.White else pal.ink2.color()) }
        }
    }
}

/** Picks the visual for this song (kept with it in the library file) or for every song. */
@Composable
fun VisualPicker(t: Track, songChoice: String?, onClose: () -> Unit) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    val readOnly = app.active?.preview == true
    var saving by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onClose,
        confirmButton = { TextButton(onClick = onClose) { Text(stringResource(R.string.visual_done)) } },
        title = { Text(stringResource(R.string.visual_pick_title)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                if (t.isLibrary) {
                    Muted(stringResource(R.string.visual_this_song), 11.sp)
                    Spacer(Modifier.height(8.dp))
                    val follow = "Default"
                    val followName = stringResource(R.string.visual_follow, visualName(app.settings.visualSetting))
                    VisualChoices(listOf(follow) + VISUAL_CHOICES, songChoice ?: follow, label = { if (it == follow) followName else visualName(it) }) { v ->
                        val api = app.api ?: return@VisualChoices
                        if (saving || readOnly) return@VisualChoices
                        saving = true
                        scope.launch {
                            try {
                                SongVisuals.set(api, t.id, v.takeIf { it != follow })
                            } catch (e: ApiException) {
                                app.showToast(if (e.status == 403) app.str(R.string.visual_song_admin) else e.message ?: "")
                            } finally {
                                saving = false
                            }
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Muted(stringResource(R.string.visual_song_kept), 12.sp)
                    Spacer(Modifier.height(18.dp))
                }
                Muted(stringResource(R.string.visual_all_songs), 11.sp)
                Spacer(Modifier.height(8.dp))
                VisualChoices(VISUAL_CHOICES, app.settings.visualSetting) { v ->
                    if (!readOnly) app.updateSettings { it.copy(visual = v, visualPicked = true) }
                }
                Spacer(Modifier.height(6.dp))
                Muted(stringResource(R.string.visual_auto_sub), 12.sp)
            }
        },
    )
}
