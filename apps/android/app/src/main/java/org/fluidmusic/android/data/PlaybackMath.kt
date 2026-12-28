package org.fluidmusic.android.data

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

// Pure helpers for the player, the same as apps/desktop/src/lib/playback.ts:
// ReplayGain, crossfade and gapless timing, podcast speed.

val CROSSFADES = listOf(0, 3, 6, 12)
val PODCAST_SPEEDS = listOf(1.0, 1.25, 1.5, 2.0)

/**
 * Volume factor for "Even out volume": the track's ReplayGain (in hundredths
 * of a dB), falling back to the album's. 1 when it's off or there's no tag.
 */
fun gainFactor(gainTrack: Int?, gainAlbum: Int?, on: Boolean): Double {
    if (!on) return 1.0
    val g = gainTrack ?: gainAlbum ?: return 1.0
    return 10.0.pow(g / 2000.0)
}

fun gainFactor(t: Track?, on: Boolean) = gainFactor(t?.gain_track, t?.gain_album, on)

/** The player volume: your volume × ReplayGain × fade, never above 1. */
fun deckVolume(user: Double, factor: Double, fade: Double = 1.0): Double {
    val v = user * factor * fade
    return if (v.isFinite()) max(0.0, min(1.0, v)) else 0.0
}

/** Equal-power crossfade gains at progress p (0 → start, 1 → done). */
data class FadeGains(val out: Double, val into: Double)

fun fadeGains(p: Double): FadeGains {
    val x = max(0.0, min(1.0, p))
    return FadeGains(cos(x * PI / 2), sin(x * PI / 2))
}

/** Start loading the next song this many seconds before it's needed. */
const val PRELOAD_SECONDS = 20.0
/** Gapless: when this close to the end, a timer starts the next song. */
const val GAPLESS_WINDOW = 0.6
/** Gapless: start the next song this much before the end, to cover startup. */
const val GAPLESS_LEAD = 0.04

data class TransitionInput(
    /** Current position and length in media seconds. */
    val position: Double = 0.0,
    val duration: Double = 200.0,
    /** Playback rate (podcast speed); remaining time is in real seconds. */
    val rate: Double = 1.0,
    /** Crossfade setting in seconds (0 = off). */
    val crossfade: Int = 0,
    val gapless: Boolean = true,
    /** There's a next item that can be loaded ahead (not live radio, not repeat-one). */
    val hasNext: Boolean = true,
    /** Crossfading is allowed between these two items (not for podcasts). */
    val canFade: Boolean = true,
)

sealed interface TransitionPlan {
    data object None : TransitionPlan
    /** Load the next item ahead. */
    data object Preload : TransitionPlan
    /** Start fading to the next item over `fade` seconds. */
    data class Fade(val fade: Double) : TransitionPlan
    /** Start the next item in `wait` seconds with no fade (gapless). */
    data class Schedule(val wait: Double) : TransitionPlan
}

/** Fade length for a song of this length: the setting, at most half the song. */
fun fadeLength(crossfade: Int, durationReal: Double): Double {
    if (crossfade <= 0 || !(durationReal > 0)) return 0.0
    return min(crossfade.toDouble(), durationReal / 2)
}

/** When you press a song, the old one fades out this fast, so the new one still starts soon. */
const val PICK_FADE_OUT = 0.4
/** ... and the new one fades in over at most this long. */
const val PICK_FADE_IN_MAX = 1.5

/** What the player should do about the next item at this moment. */
fun planTransition(i: TransitionInput): TransitionPlan {
    if (!i.hasNext || !(i.duration > 0) || !i.duration.isFinite()) return TransitionPlan.None
    val rate = if (i.rate > 0) i.rate else 1.0
    val remaining = max(0.0, (i.duration - i.position) / rate)
    val fade = if (i.canFade) fadeLength(i.crossfade, i.duration / rate) else 0.0
    if (fade > 0) {
        if (remaining <= fade) return TransitionPlan.Fade(max(0.05, remaining))
        return if (remaining <= fade + PRELOAD_SECONDS) TransitionPlan.Preload else TransitionPlan.None
    }
    if (i.gapless && remaining <= GAPLESS_WINDOW) return TransitionPlan.Schedule(max(0.0, remaining - GAPLESS_LEAD))
    return if (remaining <= PRELOAD_SECONDS) TransitionPlan.Preload else TransitionPlan.None
}

/**
 * Android plays the queue in one ExoPlayer (gapless by itself), so a crossfade
 * is a fade out at the end of a song and a fade in at the start of the next.
 * Returns the fade factor (0..1) for this moment.
 *
 * @param fadeIn the song started by running into it from the previous one with a fade.
 * @param fadeInMax the longest that fade in may take, in seconds (shorter for a song you pressed).
 */
fun crossfadeGain(
    position: Double,
    duration: Double,
    rate: Double,
    crossfade: Int,
    hasNext: Boolean,
    canFade: Boolean,
    fadeIn: Boolean,
    fadeInMax: Double = Double.MAX_VALUE,
): Double {
    if (crossfade <= 0 || !canFade || !(duration > 0) || !duration.isFinite()) return 1.0
    val r = if (rate > 0) rate else 1.0
    val fade = fadeLength(crossfade, duration / r)
    if (fade <= 0) return 1.0
    var g = 1.0
    val plan = planTransition(TransitionInput(position, duration, r, crossfade, true, hasNext, canFade))
    if (plan is TransitionPlan.Fade) {
        val remaining = max(0.0, (duration - position) / r)
        g = min(g, fadeGains(1 - remaining / fade).out)
    }
    val elapsed = max(0.0, position / r)
    val into = min(fade, fadeInMax)
    if (fadeIn && elapsed < into) g = min(g, fadeGains(elapsed / into).into)
    return g
}

/** 1× → 1.25× → 1.5× → 2× → 1×. */
fun nextSpeed(s: Double): Double {
    val i = PODCAST_SPEEDS.indexOf(s)
    return PODCAST_SPEEDS[(i + 1) % PODCAST_SPEEDS.size]
}

/** "1×", "1.25×". */
fun speedLabel(s: Double): String = (if (s == s.toLong().toDouble()) s.toLong().toString() else s.toString()) + "×"

// ---------- podcast progress ----------

/** Where to start an episode (seconds): where you left off, unless you finished it. */
fun resumeAt(p: EpisodeProgress?, lengthS: Double): Double {
    if (p == null || p.done) return 0.0
    return if (p.pos_s > 5 && (lengthS <= 0 || p.pos_s < lengthS - 10)) p.pos_s else 0.0
}

/**
 * The progress to save, or null when nothing worth saving changed. Within the
 * last half minute of a long episode counts as played.
 */
fun progressEntry(prev: EpisodeProgress?, posS: Double, lengthS: Double, done: Boolean, now: Double): EpisodeProgress? {
    if (posS < 1 && !done) return null
    val finished = done || (lengthS > 0 && posS >= lengthS - 30 && lengthS > 60)
    val pos = Math.round(if (finished && lengthS > 0) lengthS else posS).toDouble()
    val entry = EpisodeProgress(pos, finished, now)
    if (prev != null && prev.done == entry.done && kotlin.math.abs(prev.pos_s - entry.pos_s) < 2) return null
    return entry
}
