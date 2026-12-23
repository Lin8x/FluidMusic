package org.fluidmusic.android

import org.fluidmusic.android.data.Ear
import org.fluidmusic.android.data.FIRST_CLASS
import org.fluidmusic.android.data.Family
import org.fluidmusic.android.data.INSTRUMENT_CLASSES
import org.fluidmusic.android.data.InstrumentModel
import org.fluidmusic.android.data.MOST_INSTRUMENTS
import org.fluidmusic.android.data.contrast
import org.fluidmusic.android.data.coverLook
import org.fluidmusic.android.data.genreMix
import org.fluidmusic.android.data.hexToHsl
import org.fluidmusic.android.data.mainColors
import org.fluidmusic.android.data.resampleForModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.sin
import kotlin.math.sqrt

/** The same checks as the desktop app's instruments.test.ts and coverColors.test.ts. */
class InstrumentsTest {
    // Unit tests run in apps/android/app.
    private val model by lazy { InstrumentModel(File("../../desktop/public/models/instruments.bin").readBytes()) }

    /** A buzzing 220 Hz note with gaps and a thump in each. */
    private val buzz = FloatArray(11200) {
        val t = it / 16000.0
        val s = t % .35
        (.4 * (2 * ((220 * t) % 1) - 1) * (if (s < .25) 1 else 0) + .5 * exp(-s * 40) * sin(2 * PI * 70 * t)).toFloat()
    }

    @Test
    fun givesTheSameAnswersAsTheOriginalYamnet() {
        val scores = model.listen(buzz, 16000)!!
        fun odds(p: Double) = ln(p / (1 - p))
        // From the original weights at full precision; packing to 8 bits moves them a little.
        for ((cls, score) in listOf(132 to .1853, 234 to .0491, 240 to .0213, 153 to .0207, 237 to .0155, 154 to .0129)) {
            assertEquals("class $cls", odds(score), odds(scores[cls - FIRST_CLASS].toDouble()), .25)
        }
    }

    @Test
    fun hearsTheSameAtAnyVolumeAndNothingInSilence() {
        val a = model.listen(buzz, 16000)!!
        val quiet = model.listen(FloatArray(buzz.size) { buzz[it] * .05f }, 16000)!!
        val top = a.indices.maxBy { a[it] }
        assertEquals(a[top], quiet[top], .001f)
        assertNull(model.listen(FloatArray(12000), 16000))
        assertNull(model.listen(buzz.copyOf(2000), 16000))
    }

    @Test
    fun resamplesWithoutFoldingHighSoundsIntoLowOnes() {
        fun tone(hz: Int) = FloatArray(4800) { sin(2 * PI * hz * it / 48000).toFloat() }
        fun rms(x: FloatArray) = sqrt(x.sumOf { (it * it).toDouble() } / x.size)
        assertEquals(1600, resampleForModel(tone(1000), 48000).size)
        assertEquals(.707, rms(resampleForModel(tone(1000), 48000)), .05)
        assertTrue(rms(resampleForModel(tone(12000), 48000)) < .02)
    }

    /** Scores where the given classes stand out and everything else is as unlikely as usual. */
    private fun scores(vararg sure: Pair<Int, Float>) = FloatArray(INSTRUMENT_CLASSES) { .0005f }.also { s -> sure.forEach { (c, v) -> s[c - FIRST_CLASS] = v } }

    @Test
    fun drawsWhatStandsOutOnceItHasHeardALittle() {
        val ear = Ear()
        val guitarAndDrums = scores(135 to .4f, 136 to .2f, 156 to .2f, 157 to .1f)
        ear.add(guitarAndDrums)
        assertNull(ear.mix())
        ear.add(guitarAndDrums)
        assertEquals(setOf(Family.Guitar, Family.Drums), ear.mix()!!.keys)
    }

    @Test
    fun followsTheSongWhenTheInstrumentsChange() {
        val ear = Ear()
        repeat(8) { ear.add(scores(148 to .5f, 147 to .5f)) }
        assertEquals(1f, ear.mix()!![Family.Keys])
        repeat(20) { ear.add(scores(24 to .5f, 31 to .3f)) }
        assertEquals(setOf(Family.Voice), ear.mix()!!.keys)
    }

    @Test
    fun neverDrawsTooManyAtOnce() {
        val ear = Ear()
        repeat(2) { ear.add(FloatArray(INSTRUMENT_CLASSES) { .3f }) }
        assertTrue(ear.mix()!!.size <= MOST_INSTRUMENTS)
    }

    @Test
    fun goesByTheGenreBeforeThat() {
        assertEquals(1f, genreMix("Punk Rock")[Family.Guitar])
        assertEquals(1f, genreMix("Deep House")[Family.Synth])
        assertEquals(setOf(Family.Keys), genreMix("Solo Piano").keys)
        assertTrue(genreMix(null).isNotEmpty())
    }

    /** Pixels: each colour repeated. */
    private fun image(vararg parts: Pair<Int, Int>) = parts.flatMap { (n, c) -> List(n) { c or (0xFF shl 24) } }.toIntArray()

    @Test
    fun findsTheStrikingColoursOfACover() {
        assertEquals(listOf("#D62828", "#1E5AC8"), mainColors(image(700 to 0x141416, 200 to 0xD62828, 100 to 0x1E5AC8)))
        assertNull(mainColors(IntArray(0)))
        assertNull(mainColors(intArrayOf(0x0A141E)))
    }

    @Test
    fun aBlackAndWhiteCoverStaysGrey() {
        val look = coverLook(mainColors(image(600 to 0x141414, 400 to 0xEBEBEB))!!, false, "#F5F5F7")
        assertTrue(look.vis.all { hexToHsl(it).second < 12 })
    }

    @Test
    fun coverColoursAreAlwaysReadable() {
        for (rgb in listOf(0xFFF03C, 0xFAFAFA, 0x0A0A0A, 0x0028FF, 0x78FF3C, 0xFF69B4)) {
            for ((light, ink) in listOf(false to "#F5F5F7", true to "#1C1C1E")) {
                val look = coverLook(mainColors(image(100 to rgb))!!, light, ink)
                assertTrue(contrast(look.card, "#FFFFFF") >= 4.5)
                assertTrue("${look.wash} on $ink", contrast(look.wash, ink) >= 6.9)
                assertEquals(4, look.vis.size)
            }
        }
    }
}
