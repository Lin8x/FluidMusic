package org.fluidmusic.android.data

// Every artist has a page. One in your library opens with your songs; anyone
// else opens by name, with what can be found of theirs online. The names on a
// song each open their own page. The same rules as the desktop app's
// lib/artistPages.ts, and lib/browserlib/credits.ts for telling names apart.

/** An artist to open: by id when they're in your library, else by name. */
data class ArtistTarget(val name: String, val id: Long? = null)

/** A piece of a credit line: an artist's name to press, or the text between two of them. */
data class NamePart(val text: String, val to: ArtistTarget? = null)

/** What a song says when it doesn't know who it's by, or names a service. */
private val NOBODY = setOf("unknown artist", "various artists", "youtube", "unknown")

/** An artist's name for comparing; one written only in symbols ("!!!") is compared as it is. */
fun nameKey(name: String): String = artistKey(name).ifEmpty { name.trim().lowercase() }

private val TOPIC = Regex("\\s+-\\s+Topic\\s*$", RegexOption.IGNORE_CASE)
private val VEVO = Regex("(\\S)VEVO\\s*$")

/** The name without what YouTube adds to an artist's channel. */
fun plainName(name: String): String = name.replace(TOPIC, "").replace(VEVO, "$1").trim()

/** The names in a credit, each opening its own page. */
fun nameParts(text: String?, artists: List<ArtistTarget>): List<NamePart> {
    if (text.isNullOrEmpty()) return emptyList()
    if (text.trim().lowercase() in NOBODY || artists.isEmpty()) return listOf(NamePart(text))
    if (artists.size == 1) return listOf(NamePart(text, artists[0]))
    val out = mutableListOf<NamePart>()
    var at = 0
    for (a in artists) {
        val i = text.indexOf(a.name, at)
        // A name that isn't in the text as it's known (merged into another): list the artists instead.
        if (i < 0) return artists.flatMapIndexed { n, x -> listOfNotNull(if (n > 0) NamePart(", ") else null, NamePart(x.name, x)) }
        if (i > at) out += NamePart(text.substring(at, i))
        out += NamePart(a.name, a)
        at = i + a.name.length
    }
    if (at < text.length) out += NamePart(text.substring(at))
    return out
}

/** The names in a credit found online, like "Okon, Tide Pool feat. Salt Flats". [known] are your artists, in lower case. */
fun nameParts(text: String?, known: Set<String> = emptySet()): List<NamePart> =
    nameParts(text, splitCredit(text.orEmpty(), known).map { ArtistTarget(it) })

/** A song's artist line in parts. A station or a podcast isn't by an artist. */
fun Track.nameParts(known: Set<String> = emptySet()): List<NamePart> = when {
    radio != null || podcast != null -> listOf(NamePart(displayArtist))
    allArtists.isNotEmpty() -> nameParts(displayArtist, allArtists.map { ArtistTarget(it.name, it.id) })
    else -> nameParts(displayArtist, known)
}

fun Album.nameParts(known: Set<String> = emptySet()): List<NamePart> {
    val name = album_artist ?: "Unknown artist"
    return if (album_artist_id != null) nameParts(name, listOf(ArtistTarget(name, album_artist_id))) else nameParts(name, known)
}

// ---------- telling the names in a credit apart (core/src/credits.rs explains the rules) ----------

private val ONE_ARTIST = setOf(
    "blood, sweat & tears", "bob marley & the wailers", "crosby, stills & nash", "crosby, stills, nash & young",
    "dave dee, dozy, beaky, mick & tich", "derek & the dominos", "earth, wind & fire", "emerson, lake & palmer",
    "florence + the machine", "hootie & the blowfish", "invisible, inc.", "iron & wine", "kc & the sunshine band",
    "lambert, hendricks & ross", "medeski, martin & wood", "mumford & sons", "now, now", "oh, sleeper",
    "peter, bjorn & john", "peter, paul & mary", "portugal, the man", "simon & garfunkel", "sly & the family stone",
    "the good, the bad & the queen", "the mamas & the papas", "tyler, the creator", "up, bustle & out",
)
private val SUFFIX = Regex("(jr\\.?|sr\\.?|ii|iii|iv|inc\\.?|ltd\\.?|llc)", RegexOption.IGNORE_CASE)
private val BACKING = Regex("(sons|friends|co\\.?|company|orchestra|band|family|crew)", RegexOption.IGNORE_CASE)
private val BACKING_START = Regex("^(the|his|her|their) ", RegexOption.IGNORE_CASE)
private val STRONG = Regex(" [(\\[](?:feat\\.?|ft\\.?|featuring) | \\(with | (?:feat\\.?|ft\\.?|featuring|vs\\.?) |;| / ", RegexOption.IGNORE_CASE)
private val STRONG_OPEN = Regex("[(\\[](?=(?:feat|ft|with))", RegexOption.IGNORE_CASE)
private val WEAK = Regex(" [&+x×] ", RegexOption.IGNORE_CASE)
private val AND = Regex(" (?:&|and) ", RegexOption.IGNORE_CASE)
private val AND_START = Regex("^(?:&|and) ", RegexOption.IGNORE_CASE)
private val ONE_AND = Regex(", (?:and|&) | and ")
private val COMMA = Regex("(?<!\\d),|,(?!\\d)")

private fun isOne(name: String) = name.lowercase().replace(ONE_AND, " & ") in ONE_ARTIST

/** Cuts and trims; null when a cut would leave an empty name. */
private fun cut(s: String, by: Regex): List<String>? = s.split(by).map { it.trim() }.takeIf { p -> p.all { it.isNotEmpty() } }

private fun strong(raw: String): List<String> {
    val parts = cut(raw, STRONG)
    if (parts == null || parts.size == 1) return listOf(raw)
    // "(feat. B)": the bracket isn't part of B's name.
    val open = STRONG_OPEN.find(raw)?.value ?: return parts
    val close = if (open == "(") ")" else "]"
    return parts.mapIndexed { i, p -> if (i > 0 && p.endsWith(close)) p.dropLast(1).trim().ifEmpty { p } else p }
}

private fun weak(name: String, known: Set<String>): List<String> {
    val parts = cut(name, WEAK)
    if (parts == null || parts.size == 1 || isOne(name)) return listOf(name)
    fun has(p: String) = p.lowercase() in known
    val ok = parts.any(::has) && parts.drop(1).all { has(it) || !(BACKING.matches(it) || BACKING_START.containsMatchIn(it)) }
    return if (ok) parts else listOf(name)
}

private fun commas(name: String, known: Set<String>): List<String> {
    if (isOne(name)) return listOf(name)
    val bits = name.split(COMMA)
    if (bits.size == 1) return weak(name, known)
    val parts = mutableListOf<String>()
    var i = 0
    while (i < bits.size) {
        var j = bits.lastIndex
        while (j > i && !isOne(bits.subList(i, j + 1).joinToString(",").trim())) j--
        while (j + 1 < bits.size && SUFFIX.matches(bits[j + 1].trim())) j++
        parts += bits.subList(i, j + 1).joinToString(",").trim()
        i = j + 1
    }
    if (parts.size == 1) return weak(name, known)
    if (parts.any { it.isEmpty() }) return listOf(name)
    // The end of a list: "A, B & C", "A, B and C", "A, B, and C".
    val last = parts.last().replace(AND_START, "").trim()
    val halves = if (isOne(last)) null else cut(last, AND)
    val end = if (halves?.size == 2 && !BACKING.matches(halves[1])) halves else listOf(last)
    return parts.dropLast(1).flatMap { weak(it, known) } + end
}

/** The artists in an artist tag, in order, each once. */
fun splitCredit(raw: String, known: Set<String> = emptySet()): List<String> =
    if (raw.isBlank()) emptyList() else if (isOne(raw)) listOf(raw) else strong(raw).flatMap { commas(it, known) }.distinct()
