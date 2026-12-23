package org.fluidmusic.android

import org.fluidmusic.android.data.AudioAnalyser
import org.fluidmusic.android.data.AudioFrame
import org.fluidmusic.android.data.resolveVisual
import org.fluidmusic.android.data.visualOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin
import kotlin.random.Random

class AudioAnalysisTest {
    private val rate = 44100

    private fun run(seconds: Double, sample: (Double) -> Double): List<AudioFrame> {
        val a = AudioAnalyser()
        a.reset(rate)
        val out = ArrayList<AudioFrame>()
        val total = (seconds * rate).toInt()
        for (i in 0 until total) {
            if (a.add(sample(i.toDouble() / rate).toFloat())) out += a.frame()
        }
        return out
    }

    /** A kick drum every [beat] seconds over a quiet pad. */
    private fun kicks(beat: Double, noise: Random = Random(1)) = { t: Double ->
        val since = t % beat
        val kick = exp(-since * 25) * sin(2 * PI * (60 + 90 * exp(-since * 30)) * since)
        .8 * kick + .05 * sin(2 * PI * 440 * t) + .02 * (noise.nextDouble() - .5)
    }

    @Test
    fun aToneLightsUpItsOwnBand() {
        val frames = run(1.0) { t -> .5 * sin(2 * PI * 1000 * t) }
        val bands = frames.last().bands
        val top = bands.indices.maxBy { bands[it] }
        // 1 kHz sits about two thirds of the way up a 40 Hz–16 kHz log scale.
        assertTrue("band $top", top in 18..26)
        assertTrue(bands[0] < bands[top] - .3f)
        assertTrue(frames.last().level > .6f)
    }

    @Test
    fun silenceIsQuietAndHasNoBeats() {
        val frames = run(3.0) { 0.0 }
        assertTrue(frames.all { !it.beat && it.level == 0f })
    }

    @Test
    fun kicksAreFoundOnTheBeat() {
        val beat = 0.5 // 120 bpm
        val frames = run(12.0, kicks(beat))
        val beats = frames.filter { it.beat }.map { it.at }
        // Roughly one found per kick (the first few seconds warm up).
        assertTrue("${beats.size} beats", beats.size in 18..25)
        // Each lands within a slice of a kick.
        assertTrue(beats.all { b -> val off = b % beat; off < .05 || off > beat - .05 })
    }

    @Test
    fun aSongsOwnChoiceWinsOverTheSetting() {
        assertEquals("Bars", resolveVisual("Bars", "Waves"))
        assertEquals("Orbit", resolveVisual(null, "Orbit"))
        assertEquals("Auto", resolveVisual("auto", "Waves"))
        assertEquals("Off", resolveVisual("Off", "Bars"))
        assertEquals("Waves", resolveVisual("Lasers", "nonsense"))
        assertEquals("Auto", visualOrNull(" AUTO "))
    }
}
