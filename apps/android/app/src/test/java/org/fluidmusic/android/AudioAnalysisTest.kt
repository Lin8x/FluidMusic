package org.fluidmusic.android

import org.fluidmusic.android.data.AudioAnalyser
import org.fluidmusic.android.data.AudioFrame
import org.fluidmusic.android.data.SoundCharacter
import org.fluidmusic.android.data.fittingVisual
import org.fluidmusic.android.data.resolveVisual
import org.fluidmusic.android.data.visualForGenre
import org.fluidmusic.android.data.visualOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin
import kotlin.random.Random

class AudioAnalysisTest {
    private val rate = 44100

    private fun run(seconds: Double, sample: (Double) -> Double): Pair<List<AudioFrame>, SoundCharacter> {
        val a = AudioAnalyser()
        a.reset(rate, newSong = true)
        val out = ArrayList<AudioFrame>()
        val total = (seconds * rate).toInt()
        for (i in 0 until total) {
            if (a.add(sample(i.toDouble() / rate).toFloat())) out += a.frame()
        }
        return out to a.character()
    }

    /** A kick drum every [beat] seconds over a quiet pad. */
    private fun kicks(beat: Double, noise: Random = Random(1)) = { t: Double ->
        val since = t % beat
        val kick = exp(-since * 25) * sin(2 * PI * (60 + 90 * exp(-since * 30)) * since)
        .8 * kick + .05 * sin(2 * PI * 440 * t) + .02 * (noise.nextDouble() - .5)
    }

    @Test
    fun aToneLightsUpItsOwnBand() {
        val (frames, _) = run(1.0) { t -> .5 * sin(2 * PI * 1000 * t) }
        val bands = frames.last().bands
        val top = bands.indices.maxBy { bands[it] }
        // 1 kHz sits about two thirds of the way up a 40 Hz–16 kHz log scale.
        assertTrue("band $top", top in 18..26)
        assertTrue(bands[0] < bands[top] - .3f)
        assertTrue(frames.last().level > .6f)
    }

    @Test
    fun silenceIsQuietAndHasNoBeats() {
        val (frames, c) = run(3.0) { 0.0 }
        assertTrue(frames.all { !it.beat && it.level == 0f })
        assertEquals(0f, c.beatRate)
    }

    @Test
    fun kicksAreFoundOnTheBeat() {
        val beat = 0.5 // 120 bpm
        val (frames, c) = run(12.0, kicks(beat))
        val beats = frames.filter { it.beat }.map { it.at }
        // Roughly one found per kick (the first few seconds warm up).
        assertTrue("${beats.size} beats", beats.size in 18..25)
        // Each lands within a slice of a kick.
        assertTrue(beats.all { b -> val off = b % beat; off < .05 || off > beat - .05 })
        assertTrue("steadiness ${c.steadiness}", c.steadiness > .8f)
        assertEquals(120f, c.bpm!!, 4f)
    }

    @Test
    fun noiseHasNoSteadyBeat() {
        val r = Random(7)
        val (_, c) = run(12.0) { .1 * (r.nextDouble() - .5) }
        assertNull(c.bpm)
    }

    @Test
    fun theGenreDecidesWhenItSaysEnough() {
        assertEquals("Pulse", visualForGenre("Deep House"))
        assertEquals("Bars", visualForGenre("Alternative Rock"))
        assertEquals("Waves", visualForGenre("Ambient"))
        assertEquals("Orbit", visualForGenre("Lo-Fi Hip Hop"))
        assertNull(visualForGenre("Polka"))
        assertNull(visualForGenre(null))
    }

    @Test
    fun theSoundDecidesOtherwise() {
        fun c(level: Float, bass: Float, bright: Float, rate: Float, steady: Float) = SoundCharacter(20.0, level, bass, bright, rate, steady, null)
        assertEquals("Waves", fittingVisual(null, null))
        assertEquals("Waves", fittingVisual(null, c(.6f, .7f, .5f, 2f, .9f).copy(seconds = 4.0)))
        assertEquals("Waves", fittingVisual(null, c(.2f, .5f, .5f, .5f, .2f)))
        assertEquals("Pulse", fittingVisual(null, c(.6f, .7f, .4f, 2f, .9f)))
        assertEquals("Bars", fittingVisual(null, c(.6f, .3f, .5f, 1.5f, .3f)))
        assertEquals("Orbit", fittingVisual(null, c(.4f, .5f, .3f, 1.2f, .3f)))
        // And from real-ish sound: steady kicks thump.
        val (_, k) = run(12.0, kicks(.5))
        assertEquals(k.toString(), "Pulse", fittingVisual(null, k))
    }

    @Test
    fun aSongsOwnChoiceWinsOverTheSetting() {
        assertEquals("Bars", resolveVisual("Bars", "Waves", "Ambient", null))
        assertEquals("Orbit", resolveVisual(null, "Orbit", "House", null))
        assertEquals("Pulse", resolveVisual(null, "Auto", "House", null))
        assertEquals("Pulse", resolveVisual("auto", "Waves", "House", null))
        assertEquals("Off", resolveVisual("Off", "Bars", null, null))
        assertEquals("Waves", resolveVisual("Lasers", "nonsense", null, null))
        assertEquals("Auto", visualOrNull(" AUTO "))
    }
}
