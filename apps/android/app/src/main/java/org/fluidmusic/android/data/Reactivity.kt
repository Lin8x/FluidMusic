package org.fluidmusic.android.data

import kotlin.math.exp
import kotlin.math.max

// How strongly the Now playing visuals follow the music. Songs are mixed
// loud, so raw levels barely change from second to second; each level is
// measured against the song's own recent quiet and loud moments instead, so
// every beat and drop shows. The setting then spreads or narrows that motion.
// Same as the desktop app's lib/reactivity.ts.

/** The choices, in the order they're offered. "Steady" ignores the music and keeps a steady beat. */
val VISUAL_REACTS = listOf("Steady", "A little", "A lot", "Max")
const val DEFAULT_REACT = "A lot"

/** How far motion spreads around its resting point; 0 ignores the music. */
fun reactGain(r: String?): Float = when (r) {
    "Steady" -> 0f
    "A little" -> .55f
    "Max" -> 1.7f
    else -> 1.2f
}

private const val REST = .35f

/** Spreads a 0..1 reading around a resting point: small gains calm it, large ones make it jump. */
fun shapeReact(n: Float, gain: Float): Float = (REST + (n - REST) * gain).coerceIn(0f, 1f)

/**
 * Follows the quietest and loudest a signal has been lately and says where
 * the current value sits between them (0..1). Rises to a new peak at once and
 * forgets old ones over a few seconds, so a quiet song moves as much as a loud one.
 */
class Envelope(private val minSpan: Float = .04f) {
    var lo = 0f
        private set
    var hi = 0f
        private set
    private var started = false

    fun next(x: Float, dt: Float = 1 / 60f): Float {
        if (!started) {
            started = true
            lo = x
            hi = x + minSpan
        }
        fun k(rate: Float) = 1f - exp(-rate * dt)
        lo += (x - lo) * k(if (x < lo) 30f else .3f)
        hi += (x - hi) * k(if (x > hi) 30f else .4f)
        return ((x - lo) / max(minSpan, hi - lo)).coerceIn(0f, 1f)
    }
}
