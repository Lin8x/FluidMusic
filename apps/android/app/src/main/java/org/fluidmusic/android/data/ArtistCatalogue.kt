package org.fluidmusic.android.data

import kotlinx.serialization.Serializable
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

// "All songs" on an artist's page: everything they released (from Deezer,
// through your server) together with the songs of theirs you have and the ones
// found on your services, as one list to sort and filter. The same rules as
// the desktop app's artistCatalogue.ts.

/** One song in an artist's catalogue. [artist] is someone else when they're a guest on it. */
@Serializable
data class CatalogueSong(
    val title: String,
    val artist: String,
    /** The single, EP or album it's on. */
    val release: String = "",
    val kind: String = "single",
    /** The day that release came out, as YYYY-MM-DD. */
    val date: String = "",
    val duration_ms: Long? = null,
    /** How much it's played on Deezer: higher is more. */
    val rank: Long = 0,
    val image: String? = null,
    /** Its page on Deezer. */
    val url: String = "",
)

@Serializable
data class ArtistSongsRequest(val name: String, val from: Int = 0)

/** A part of an artist's catalogue; [next] is where to go on, null when that's all. */
@Serializable
data class ArtistSongsPart(val songs: List<CatalogueSong> = emptyList(), val next: Int? = null, val lookups: List<Lookup> = emptyList())

/** One song on the list, and every way there is to play it. */
data class ArtistSong(
    val key: String,
    val title: String,
    val artist: String?,
    /** The release it first came out on. */
    val release: String?,
    /** When it came out: YYYY-MM-DD, only the year for some of your own songs, "" when nobody says. */
    val date: String,
    val duration_ms: Long?,
    /** How much it's played on Deezer; 0 when not known. */
    val rank: Long = 0,
    val image: String? = null,
    /** Your copy. */
    val mine: Track? = null,
    /** A free copy. */
    val free: Track? = null,
    /** Where it plays on your services. */
    val hit: ExternalHit? = null,
    /** What the catalogue says, to find it on your services. */
    val song: CatalogueSong? = null,
)

enum class SongSort(val label: String) { Newest("Newest"), Oldest("Oldest"), Played("Most played"), Title("A to Z") }
enum class SongShow(val label: String) { All("All"), New("Songs I don't have"), Mine("In my library") }

data class SongFilter(
    /** Words to find in the title, artist, release or year. */
    val words: String = "",
    val sort: SongSort = SongSort.Newest,
    val show: SongShow = SongShow.All,
    /** Leave out remixes, live recordings and the like. */
    val originals: Boolean = false,
    /** Only instrumentals, none of them, or (null) both. */
    val vocals: Vocals? = null,
)

/** Names many different songs of one artist have: only the same length makes them the same song. */
private val COMMON = setOf("intro", "outro", "interlude", "skit", "prelude", "untitled", "bonus track")

private fun keyOf(title: String): String = songKey(plainTitle(title)).ifEmpty { title.trim().lowercase() }

private fun idOf(title: String, ms: Long?): String = keyOf(title).let { if (it in COMMON) "$it ${((ms ?: 0) + 2500) / 5000}" else it }

private val VERSION_WORD = Regex("\\b(live|remix(ed)?|rmx|mix|edit|acoustic|instrumental|karaoke|demo|sped up|slowed|a ?cappella|unplugged|dub)\\b")
private val IN_BRACKETS = Regex("[(\\[]([^)\\]]*)[)\\]]")
private val AFTER_DASH = Regex("\\s[-–—]\\s+(.*)$")

/** Whether the title says it's a remix, a live recording or another version of a song. */
fun isVersion(title: String): Boolean {
    val t = foldText(title)
    val said = IN_BRACKETS.findAll(t).map { it.groupValues[1] }.toList() + listOfNotNull(AFTER_DASH.find(t)?.groupValues?.get(1))
    return said.any { VERSION_WORD.containsMatchIn(it.replace("original mix", "")) }
}

/**
 * The list, each song once. A song on several releases counts from the first
 * one, so a reissue doesn't make an old song new. [owned] are your songs by
 * the artist, [index] finds your copy of any song.
 */
fun artistSongs(catalogue: List<CatalogueSong>, owned: List<Track>, hits: List<ExternalHit>, free: List<Track>, index: OwnedIndex): List<ArtistSong> {
    val by = LinkedHashMap<String, ArtistSong>()
    for (s in catalogue) {
        val key = idOf(s.title, s.duration_ms)
        val was = by[key]
        val rank = maxOf(was?.rank ?: 0, s.rank)
        by[key] = if (was != null && was.date <= s.date) was.copy(rank = rank)
        else ArtistSong(key, s.title, s.artist, s.release, s.date, s.duration_ms, rank, s.image, song = s)
    }

    val own = HashMap<String, Track>()
    owned.forEach { own.putIfAbsent(idOf(it.title ?: "", it.duration_ms), it) }
    val found = HashMap<String, MutableList<ExternalHit>>()
    for (h in hits) setOf(keyOf(h.title), keyOf(songOf(h.title, h.artist).first)).forEach { found.getOrPut(it) { mutableListOf() }.add(h) }
    val used = HashSet<Long>()
    for ((key, x) in by.entries.map { it.key to it.value }) {
        val mine = own[key] ?: index.copyOf(null, x.title, x.artist, x.duration_ms)
        if (mine != null) used += mine.id
        by[key] = if (mine != null) x.copy(mine = mine) else x.copy(hit = found[keyOf(x.title)]?.let { matchHit(x.song!!.asNew(), it) })
    }

    // Yours that the catalogue doesn't have.
    for (t in owned) if (t.id !in used) {
        by["mine:${t.id}"] = ArtistSong("mine:${t.id}", t.displayTitle, t.artist, t.album, t.year?.takeIf { it > 0 }?.toString() ?: "", t.duration_ms, mine = t)
    }
    for (t in free) {
        val k = idOf(t.title ?: "", t.duration_ms)
        val same = by[k]
        if (same != null) {
            if (same.mine == null && same.free == null) by[k] = same.copy(free = t)
        } else {
            val key = "free:${t.external?.id ?: t.id}"
            by[key] = ArtistSong(key, t.displayTitle, t.artist, null, "", t.duration_ms, free = t)
        }
    }
    // Only what isn't another video of a song that's there already.
    val once = HashSet<String>()
    for (h in hits) {
        val name = songOf(h.title, h.artist).first
        if (idOf(h.title, h.duration_ms) in by || idOf(name, h.duration_ms) in by || !once.add(keyOf(name))) continue
        val key = "${h.service}:${h.id}"
        by[key] = ArtistSong(key, h.title, h.artist, null, "", h.duration_ms, image = h.image, hit = h)
    }
    return by.values.toList()
}

/** This as the question [matchHit] answers. */
fun CatalogueSong.asNew() = NewSong(artist = artist, title = title, release = release, kind = kind, date = date, duration_ms = duration_ms, image = image, url = url)

/** How to download a song on the list, or null when you have it or it's only on a free music site. */
fun ArtistSong.toGet(): SongToGet? {
    if (mine != null) return null
    val page = hit?.takeIf { it.service == ServiceIds.YOUTUBE || it.service == ServiceIds.SOUNDCLOUD }?.url
    if (page == null && song == null) return null
    return SongToGet(title, artist, duration_ms, page, song?.url)
}

/** Everything on the list you don't have, newest first; [originals] leaves out remixes, live recordings and the like. */
fun List<ArtistSong>.allToGet(originals: Boolean): List<SongToGet> = pick(SongFilter(originals = originals)).mapNotNull { it.toGet() }

/** By its name on the list, or your copy's details. */
val ArtistSong.isInstrumental: Boolean
    get() = isInstrumental(title, artist, release) || mine?.isInstrumental == true

/** The songs that pass the filter, in the order picked. Ones without a date (or plays) go last. */
fun List<ArtistSong>.pick(f: SongFilter): List<ArtistSong> {
    val words = foldText(f.words).split(Regex("\\s+")).filter { it.isNotEmpty() }
    val out = filter { x ->
        when {
            f.show == SongShow.Mine && x.mine == null -> false
            f.show == SongShow.New && x.mine != null -> false
            f.originals && isVersion(x.title) -> false
            f.vocals != null && !f.vocals.fits(x.isInstrumental) -> false
            words.isEmpty() -> true
            else -> foldText("${x.title} ${x.artist ?: ""} ${x.release ?: ""} ${x.date.take(4)}").let { hay -> words.all { it in hay } }
        }
    }
    return when (f.sort) {
        SongSort.Title -> out.sortedBy { foldText(it.title) }
        SongSort.Played -> out.sortedWith(compareByDescending<ArtistSong> { it.rank }.thenByDescending { it.date })
        SongSort.Oldest -> out.sortedWith(compareBy<ArtistSong> { it.date.isEmpty() }.thenBy { it.date })
        SongSort.Newest -> out.sortedByDescending { it.date }
    }
}

/** "Nov 20, 2026", or only the year when that's all there is. */
fun cameOut(date: String): String =
    runCatching { LocalDate.parse(date).format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)) }.getOrDefault(date)
