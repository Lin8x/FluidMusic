package org.fluidmusic.android.ui

import android.content.Context
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.fluidmusic.android.R
import org.fluidmusic.android.data.Ear
import org.fluidmusic.android.data.Family
import org.fluidmusic.android.data.InstrumentModel
import org.fluidmusic.android.data.Mix
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.genreMix
import org.fluidmusic.android.data.reactGain
import org.fluidmusic.android.playback.AudioTap

/** Which instruments are in the song playing now, heard from its sound. */
object Instruments {
    private var song by mutableStateOf<String?>(null)
    private var mix by mutableStateOf<Mix?>(null)
    private var ear = Ear()
    private var model: InstrumentModel? = null
    private var broken = false

    fun keyOf(t: Track?) = t?.let { "${it.id}|${it.title}" }

    /** What's been heard in [t], or null until it has listened a little. */
    fun heardIn(t: Track?): Mix? = mix.takeIf { t != null && song == keyOf(t) }

    /** Listens to [key] for as long as it's on screen. Often at first; every few seconds once it knows the song. */
    suspend fun listen(ctx: Context, key: String) {
        if (song != key) {
            song = key
            mix = null
            ear = Ear()
        }
        while (!broken) {
            delay(if (ear.heard < 6) 1000 else 3000)
            // Frames stop when the app isn't on screen, and so does listening.
            withFrameNanos { }
            val ear = ear
            val scores = withContext(Dispatchers.Default) {
                val m = model ?: runCatching { InstrumentModel(ctx.assets.open("instruments.bin").use { it.readBytes() }) }.getOrNull().also { model = it }
                if (m == null) broken = true
                AudioTap.recent()?.let { (samples, rate) -> m?.listen(samples, rate) }
            } ?: continue
            ear.add(scores)
            mix = ear.mix()
        }
    }
}

/**
 * The "Auto" visual: draws the instruments in the song as they play. Before
 * it has heard enough, or when the sound can't be heard (it's playing on
 * another device), the song's genre says which instruments to draw, moving
 * to a steady beat. [colors] are four, from the cover or the theme.
 */
@Composable
fun InstrumentVisual(t: Track?, playing: Boolean, colors: List<Color>, modifier: Modifier = Modifier, bpm: Float = 100f) {
    val ctx = LocalContext.current.applicationContext
    val light = P.pal.light
    val gain = reactGain(LocalApp.current.settings.visualReact)
    val scene = remember { InstrumentScene() }
    val key = Instruments.keyOf(t)
    var frame by remember { mutableIntStateOf(0) }
    var step by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(key, playing) { if (playing && key != null) Instruments.listen(ctx, key) }
    LaunchedEffect(playing, key, gain, bpm) {
        val usual = genreMix(t?.genre)
        var last = 0L
        // Runs while playing, and after a pause until everything has settled.
        while (playing || !scene.still) {
            withFrameNanos { now ->
                val dt = if (last == 0L) 0f else ((now - last) / 1e9f).coerceAtMost(.1f)
                last = now
                scene.step(dt, playing, if (playing && gain > 0f) AudioTap.read() else null, Instruments.heardIn(t) ?: usual, gain, bpm)
                step = dt
                frame++
            }
        }
    }
    Canvas(modifier) {
        if (frame < 0) return@Canvas // read so it redraws every frame
        scene.draw(this, colors, light, step)
    }
}

/** "Hearing: Guitar, Drums" for the song playing, or null when nothing's been heard. */
@Composable
fun hearing(t: Track?): String? {
    val mix = Instruments.heardIn(t)?.takeIf { it.isNotEmpty() } ?: return null
    val names = mix.entries.sortedByDescending { it.value }.map { (f, _) ->
        stringResource(
            when (f) {
                Family.Drums -> R.string.instrument_drums
                Family.Bass -> R.string.instrument_bass
                Family.Guitar -> R.string.instrument_guitar
                Family.Keys -> R.string.instrument_keys
                Family.Synth -> R.string.instrument_synth
                Family.Strings -> R.string.instrument_strings
                Family.Winds -> R.string.instrument_winds
                Family.Bells -> R.string.instrument_bells
                Family.Voice -> R.string.instrument_voice
            },
        )
    }
    return stringResource(R.string.visual_hearing, names.joinToString(", "))
}
