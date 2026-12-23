package org.fluidmusic.android.data

import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min

// From the model's many classes to the nine kinds of instrument the visuals
// draw, and which of them are playing now. Same as the desktop app's
// lib/instruments/families.ts.

enum class Family { Drums, Bass, Guitar, Keys, Synth, Strings, Winds, Bells, Voice }

/** How present each kind is, 0..1; ones that aren't playing may be left out. */
typealias Mix = Map<Family, Float>

/**
 * The AudioSet classes that point to each kind, with how sure the model
 * usually is of them in music (log-odds, the upper quarter over 60 songs).
 * In a full mix every class scores low, so each is judged against its own usual.
 */
private val EVIDENCE: Map<Family, List<Pair<Int, Double>>> = mapOf(
    // Percussion, drum kit, drum machine, drum, bass drum, snare, hi-hat.
    Family.Drums to listOf(156 to -4.7, 157 to -5.5, 158 to -6.7, 159 to -5.6, 163 to -6.4, 160 to -6.8, 167 to -7.7),
    // Bass guitar, double bass.
    Family.Bass to listOf(137 to -6.1, 189 to -7.8),
    // Plucked strings, guitars, strumming, banjo, mandolin, ukulele; rock, metal and punk.
    Family.Guitar to listOf(134 to -4.9, 135 to -5.0, 136 to -6.1, 138 to -6.1, 139 to -7.0, 141 to -5.9, 142 to -9.4, 144 to -8.1, 146 to -6.7, 214 to -5.4, 215 to -6.7, 216 to -6.4),
    // Keyboard, piano, electric piano, organ.
    Family.Keys to listOf(147 to -5.0, 148 to -5.7, 149 to -6.0, 150 to -7.2),
    // Synthesizer, sampler; electronic, techno, house and dance music.
    Family.Synth to listOf(153 to -5.3, 154 to -5.5, 234 to -5.0, 236 to -6.0, 235 to -6.1, 240 to -6.3, 267 to -5.8),
    // Bowed strings, violin, cello, orchestra, string section.
    Family.Strings to listOf(184 to -6.1, 186 to -6.4, 188 to -7.8, 179 to -6.2, 185 to -10.1),
    // Brass, trumpet, woodwind, flute, saxophone, clarinet, harmonica, accordion.
    Family.Winds to listOf(180 to -7.0, 182 to -7.7, 190 to -6.1, 191 to -6.9, 192 to -7.0, 193 to -8.5, 203 to -7.7, 204 to -7.8),
    // Mallets, xylophone, glockenspiel, vibraphone, bell, chime.
    Family.Bells to listOf(174 to -6.4, 175 to -6.7, 176 to -6.6, 177 to -8.5, 195 to -5.3, 200 to -7.9),
    // Singing, choir, rapping, vocal music.
    Family.Voice to listOf(24 to -4.6, 25 to -7.3, 31 to -6.6, 250 to -8.8),
)

/** How many kinds are drawn at once; more than this turns to noise. */
const val MOST_INSTRUMENTS = 4

/** Adds up listens (one a second or so) into which instruments are playing. */
class Ear {
    private var avg = DoubleArray(0)
    var heard = 0
        private set

    /** Takes the model's answer for one moment. Later moments slowly replace earlier ones. */
    fun add(scores: FloatArray) {
        if (avg.size != scores.size) avg = DoubleArray(scores.size)
        val k = 1.0 / min(++heard, 6)
        for (i in scores.indices) {
            val s = scores[i].toDouble().coerceIn(1e-6, 1 - 1e-6)
            avg[i] += (ln(s / (1 - s)) - avg[i]) * k
        }
    }

    /** What's playing, or null before two listens (one can catch a pause or an odd moment). */
    fun mix(): Mix? {
        if (heard < 2) return null
        val order = EVIDENCE.map { (f, classes) ->
            val (a, b) = classes.map { (c, usual) -> avg[c - FIRST_CLASS] - usual }.sortedDescending()
            f to (a + b) / 2
        }.sortedByDescending { it.second }
        val top = order.first().second
        return order.take(MOST_INSTRUMENTS).mapIndexed { at, (f, score) ->
            // Present when it stands out from its usual, and isn't far behind the clearest one.
            val v = (((score + 1.2) / 1.8).coerceIn(0.0, 1.0) * ((score - top + 2.6) / 1.8).coerceIn(0.0, 1.0)).toFloat()
            f to if (at == 0) max(.7f, v) else if (v < .25f) 0f else v
        }.filter { it.second > 0 }.toMap()
    }
}

private val GENRE_MIXES: List<Pair<List<String>, Mix>> = listOf(
    listOf("piano") to mapOf(Family.Keys to 1f),
    listOf("classical", "orchestra", "score", "soundtrack", "opera") to mapOf(Family.Strings to 1f, Family.Winds to 0.6f, Family.Keys to 0.5f),
    listOf("ambient", "new age", "drone", "meditation", "sleep") to mapOf(Family.Strings to 0.8f, Family.Bells to 0.6f, Family.Synth to 0.4f),
    listOf("lo-fi", "lofi", "chill") to mapOf(Family.Keys to 0.9f, Family.Drums to 0.6f, Family.Bass to 0.5f),
    listOf("jazz", "swing", "big band", "ska") to mapOf(Family.Winds to 0.9f, Family.Keys to 0.7f, Family.Drums to 0.5f, Family.Bass to 0.6f),
    listOf("metal", "rock", "punk", "grunge", "hardcore", "emo", "indie", "alternative", "blues") to mapOf(Family.Guitar to 1f, Family.Drums to 0.9f, Family.Bass to 0.5f, Family.Voice to 0.4f),
    listOf("folk", "acoustic", "singer", "country", "bluegrass", "bossa", "flamenco") to mapOf(Family.Guitar to 1f, Family.Voice to 0.7f),
    listOf("house", "techno", "trance", "edm", "electro", "dance", "dubstep", "drum and bass", "drum & bass", "dnb", "synth", "chiptune", "garage", "phonk") to mapOf(Family.Synth to 1f, Family.Drums to 1f, Family.Bass to 0.7f),
    listOf("hip hop", "hip-hop", "rap", "trap", "grime", "drill", "reggaeton") to mapOf(Family.Voice to 0.9f, Family.Drums to 0.9f, Family.Bass to 0.9f),
    listOf("soul", "r&b", "rnb", "funk", "disco", "gospel", "reggae") to mapOf(Family.Bass to 0.9f, Family.Voice to 0.8f, Family.Drums to 0.7f, Family.Keys to 0.4f),
    listOf("pop", "choir", "vocal", "a cappella") to mapOf(Family.Voice to 0.9f, Family.Synth to 0.6f, Family.Drums to 0.7f),
)

/** The instruments a genre usually has, for before the song has been heard (or when it can't be). */
fun genreMix(genre: String?): Mix {
    val g = genre?.lowercase() ?: ""
    return GENRE_MIXES.firstOrNull { (words, _) -> words.any { it in g } }?.second
        ?: mapOf(Family.Strings to .7f, Family.Drums to .6f, Family.Voice to .4f)
}
