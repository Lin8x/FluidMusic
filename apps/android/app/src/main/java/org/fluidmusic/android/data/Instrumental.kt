package org.fluidmusic.android.data

import java.text.Normalizer
import java.util.concurrent.ConcurrentHashMap

// Tells instrumentals (and karaoke or backing tracks) apart by what they are
// called: "(Instrumental)", "Off Vocal", "Inst.", "カラオケ" and the other ways
// music says "without the singing". Only words that say it on their own count
// anywhere in a title; ones that are also ordinary song names ("Karaoke",
// "Minus One") count only in brackets or after a dash. A genre with
// "Instrumental" in it, or an album of instrumentals, says it too. The same
// rules, and the same patterns, as the desktop app's lib/instrumental.ts.

/** Words that say it wherever they are in the title. */
private val SAYS = Regex(
    "(?:^|[^a-z])(?:" +
        "(?:in)?strumental(?:e|es|s|is|ny|na|version|versionen|fassung|musik)?" +
        "|off[ -]?vocals?|vocals?[ -]off|vocals? removed|(?:no|without|minus|w/o) (?:the )?(?:lead )?vocals?" +
        "|backing[ -]?tracks?|type beat|(?:karaoke|minus[ -]?one|playback) (?:version|ver|track|mix|edit)" +
        ")(?![a-z])" +
        "|インストゥルメンタル|インストルメンタル|インスト(?![ーラア])|オフ[ ・]?ボーカル|オフボ|歌なし" +
        "|伴奏|纯音乐|純音樂|純音楽|반주|인스트|инструментал|минусовк" +
        "|[^ ] (?:inst\\.|カラオケ|караоке)$",
)

/** Words that say it only in brackets or on their own after a dash. */
private const val TERMS = "(?:karaoke|instr?|minus[ -]?one|bgm|beat only|sin vo(?:z|ces)|sem vo(?:z|zes)|sans (?:voix|paroles)|senza voce|ohne gesang)"
private val MARKED = Regex("(?:^|[^a-z])$TERMS(?![a-z])|カラオケ|караоке|노래방|^(?:mr|playback|минус)$")
private val ALONE = Regex("^(?:$TERMS|カラオケ|караоке|노래방|mr|playback|минус)[. ]*$")

/** Says there is singing after all, or that the music was taken out instead. */
private val NOT = Regex(
    "non[ -]?instrumental|not (?:an )?instrumental|(?:no|without|minus|with|w/) ?(?:an? |the )?instrumental" +
        "|with (?:lead |guide )?vocals?(?![a-z])|vocals? only|acapp?ella|a cappella|無伴奏|无伴奏|무반주",
)
private val ALBUM_PART = Regex("^(?:the |official )?(?:instrumentals?|inst\\.?|karaoke|off vocal|backing tracks?)(?: (?:versions?|ver\\.?|edition|album|tracks|mixes))?$")
private val ALBUM_ALL = Regex("(?:^instrumental|(?:^|[^a-z])instrumentals)(?: (?:versions?|edition|album))?$")
private val ALBUM_MIXED = Regex("[+&]|(?:^|[^a-z])(?:and|with|plus)(?![a-z])")
private val GENRE = Regex("instrumental|karaoke|backing track|カラオケ")

private val BRACKETS = Regex("[(\\[\\{【「『〈《]([^)\\]\\}】」』〉》]*)[)\\]\\}】」』〉》]|[~〜]([^~〜]+)[~〜]")
private val GUESTS = Regex("[(\\[] ?(?:feat|ft|featuring)[. ][^)\\]]*[)\\]]")
private val DASH = Regex(" [-–—|] ")
private val SPACES = Regex("\\s+")

/** Lower case, with full-width letters and brackets made plain, and single spaces. */
private fun plain(s: String): String = Normalizer.normalize(s, Normalizer.Form.NFKC).lowercase().replace(SPACES, " ").trim()

private fun inBrackets(s: String): List<String> = BRACKETS.findAll(s).map { it.groupValues[1].ifEmpty { it.groupValues[2] }.trim() }.toList()

/** What comes after a dash, without its brackets. */
private fun afterDash(s: String): List<String> = s.replace(BRACKETS, " ").replace(SPACES, " ").trim().split(DASH).drop(1).map { it.trim() }

private fun detect(title: String, artist: String, album: String, genre: String): Boolean {
    val t = plain(title).replace(GUESTS, " ").replace(SPACES, " ").trim()
    if (NOT.containsMatchIn(t)) return false
    if (SAYS.containsMatchIn(t) || inBrackets(t).any { MARKED.containsMatchIn(it) }) return true
    // "Drake - Karaoke" is a song called Karaoke; "Low Tide - Karaoke" is one without the singing.
    val by = plain(artist)
    val named = by.isNotEmpty() && t.startsWith("$by ") && DASH.containsMatchIn(t.drop(by.length).take(3))
    if (!named && afterDash(t).any { ALONE.containsMatchIn(it) }) return true
    val g = plain(genre)
    if (GENRE.containsMatchIn(g) && !NOT.containsMatchIn(g)) return true
    val a = plain(album)
    if (NOT.containsMatchIn(a)) return false
    return (inBrackets(a) + afterDash(a)).any { ALBUM_PART.containsMatchIn(it) } || (ALBUM_ALL.containsMatchIn(a) && !ALBUM_MIXED.containsMatchIn(a))
}

private data class Named(val title: String, val artist: String, val album: String, val genre: String)

private val known = ConcurrentHashMap<Named, Boolean>()

/** Whether a song's name (or its album or genre) says it has no singing. */
fun isInstrumental(title: String?, artist: String? = null, album: String? = null, genre: String? = null): Boolean {
    val key = Named(title.orEmpty(), artist.orEmpty(), album.orEmpty(), genre.orEmpty())
    known[key]?.let { return it }
    if (known.size > 50_000) known.clear()
    return detect(key.title, key.artist, key.album, key.genre).also { known[key] = it }
}

/** A radio station or podcast never is one, whatever it's called. */
val Track.isInstrumental: Boolean
    get() = radio == null && podcast == null && isInstrumental(title, artist, album, genre)

val ExternalHit.isInstrumental: Boolean
    get() = isInstrumental(title, artist)

/** Which songs to show; null anywhere this is picked means all of them. */
enum class Vocals(val label: String) {
    Only("Only instrumentals"),
    None("No instrumentals");

    fun fits(instrumental: Boolean) = instrumental == (this == Only)
}

fun List<Track>.pickVocals(v: Vocals?): List<Track> = if (v == null) this else filter { v.fits(it.isInstrumental) }
