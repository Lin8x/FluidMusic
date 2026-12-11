package org.fluidmusic.android

import org.fluidmusic.android.data.Envelope
import org.fluidmusic.android.data.reactGain
import org.fluidmusic.android.data.shapeReact
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ReactivityTest {
    @Test
    fun makesALoudBarelyChangingSongMoveAcrossTheWholeRange() {
        val e = Envelope()
        var lo = 1f
        var hi = 0f
        for (i in 0 until 600) {
            // A mastered song: always 0.80 to 0.86 loud, with a beat every half second.
            val v = e.next(if (i % 30 < 4) .86f else .8f)
            if (i > 120) {
                lo = minOf(lo, v)
                hi = maxOf(hi, v)
            }
        }
        assertTrue(lo < .2f)
        assertTrue(hi > .9f)
    }

    @Test
    fun spreadsMoreTheMoreItShouldReact() {
        assertEquals(1f, shapeReact(1f, reactGain("Max")))
        assertTrue(shapeReact(1f, reactGain("A little")) < .75f)
        assertEquals(0f, reactGain("Steady"))
        assertEquals(reactGain("A lot"), reactGain("nonsense"))
    }
}
