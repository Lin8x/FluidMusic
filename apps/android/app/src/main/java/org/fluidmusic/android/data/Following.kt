package org.fluidmusic.android.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.Serializable
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

// Artists you like, and Home's "New from artists you like": now and then
// (daily by default, never each time the app opens) your server asks Deezer
// what those artists released lately, and FluidMusic finds each new song on
// the services you pick. Songs you have are left out. An artist Deezer
// doesn't know is looked up by name on those services and on free music
// instead. Artists you like are added to the list on their own unless you
// turn that off, and one you hide stays hidden. Only artist names and song
// titles are sent, through your server. The same rules as the desktop app's
// following.ts; the list syncs with your profile's settings.

val FOLLOW_EVERY = listOf("Every 6 hours", "Daily", "Every 3 days", "Weekly", "Only when I refresh")
val FOLLOW_SOURCES = listOf("youtube" to "YouTube", "soundcloud" to "SoundCloud", "spotify" to "Spotify", "free" to "Free music")

@Serializable
data class FollowPrefs(
    /** Whose new songs to show: added by you, or on their own ([auto]). */
    val artists: List<String> = emptyList(),
    /** Artists you took off the list, so they aren't added on their own again. */
    val hidden: List<String> = emptyList(),
    /** Add artists you like to the list on their own. */
    val auto: Boolean = true,
    val every: String = "Daily",
    val sources: List<String> = listOf("youtube", "soundcloud", "spotify", "free"),
)

fun everyMs(every: String): Long = when (every) {
    "Every 6 hours" -> 6 * 3_600_000L
    "Every 3 days" -> 3 * 86_400_000L
    "Weekly" -> 7 * 86_400_000L
    "Only when I refresh" -> Long.MAX_VALUE
    else -> 86_400_000L
}

/** Whether a look is due (never for "Only when I refresh"). */
fun followDue(now: Long, checked: Long, p: FollowPrefs): Boolean =
    p.artists.isNotEmpty() && everyMs(p.every) != Long.MAX_VALUE && now - checked >= everyMs(p.every)

/** "Checked 3 hours ago", or that it hasn't looked yet. */
fun checkedLine(now: Long, checked: Long): String {
    if (checked <= 0) return "Not checked yet"
    val m = ((now - checked) / 60_000.0).let { Math.round(it) }
    if (m < 1) return "Checked just now"
    if (m < 60) return "Checked $m minute${if (m == 1L) "" else "s"} ago"
    val h = Math.round(m / 60.0)
    if (h < 24) return "Checked $h hour${if (h == 1L) "" else "s"} ago"
    val d = Math.round(h / 24.0)
    return "Checked $d day${if (d == 1L) "" else "s"} ago"
}

private fun List<String>.without(name: String) = artistKey(name).let { k -> filter { artistKey(it) != k } }

/** Puts an artist on the list (and brings back one you hid). */
fun FollowPrefs.withArtist(name: String) = copy(artists = artists.without(name) + name.trim(), hidden = hidden.without(name))

/** Takes an artist off the list, and keeps them off. */
fun FollowPrefs.withoutArtist(name: String) = copy(artists = artists.without(name), hidden = hidden.without(name) + name.trim())

/** Plays, or songs, that make an artist one you like when you haven't liked a song of theirs. */
private const val LIKE_AT = 3

/** The list stops growing on its own here; you can still add more yourself. */
const val MAX_AUTO = 50

/** Artists you like, most first: you liked a song of theirs, played them a few times, or have a few of their songs. */
fun likedArtists(tracks: List<Track>, plays: (Track) -> Int, liked: (Track) -> Boolean): List<String> {
    class Tally(val name: String) {
        var likes = 0
        var plays = 0
        var songs = 0
        val score: Int get() = likes * 5 + this.plays + songs
    }
    val by = LinkedHashMap<String, Tally>()
    for (t in tracks) for (name in t.artistNames) {
        val k = artistKey(name)
        if (k.isEmpty() || k == "unknown artist" || k == "various artists") continue
        val x = by.getOrPut(k) { Tally(name) }
        x.songs++
        x.plays += plays(t)
        if (liked(t)) x.likes++
    }
    return by.values.filter { it.likes > 0 || it.plays >= LIKE_AT || it.songs >= LIKE_AT }.sortedByDescending { it.score }.map { it.name }
}

/** The list with artists you like added: never one you hid, and only up to [MAX_AUTO]. */
fun FollowPrefs.withLiked(liked: List<String>): FollowPrefs {
    if (!auto) return this
    val have = (artists + hidden).map { artistKey(it) }.toSet()
    val add = liked.filter { artistKey(it) !in have }.take((MAX_AUTO - artists.size).coerceAtLeast(0))
    return if (add.isEmpty()) this else copy(artists = artists + add)
}

@Serializable
data class FollowItem(
    val key: String,
    val artist: String,
    val found: Long,
    /** Where it plays. Missing when a new release isn't on your services yet. */
    val ext: ExternalHit? = null,
    val free: Suggestion? = null,
    /** The new release it's from. Missing when the artist isn't on Deezer. */
    val song: NewSong? = null,
)

/**
 * The pictures to try for a new song, best first: the release's cover, then
 * the one from where it plays. Lists saved by older versions can hold ids the
 * server has forgotten, and a YouTube video's picture is found by its id.
 */
fun FollowItem.pictureIds(): List<String> =
    listOfNotNull(song?.image, ext?.image, ext?.takeIf { it.service == "youtube" }?.let { "yt-${it.id}" }).filter { it.isNotEmpty() }.distinct()

@Serializable
data class FollowFeed(
    val checked: Long = 0,
    val items: List<FollowItem> = emptyList(),
    /** Everything ever found by name, so a song shows up as new only once. */
    val seen: List<String> = emptyList(),
    /** Artists looked up by name before: what the first look finds isn't new. */
    val known: List<String> = emptyList(),
    /** Artists asked about already; one just added is looked up right away. */
    val asked: List<String> = emptyList(),
    /** Image ids of artists' photos, by artistKey. Missing until a look by a version that asks for them. */
    val pictures: Map<String, String>? = null,
)

/** Artists on the list that were never asked about (none for "Only when I refresh"). */
fun justAdded(p: FollowPrefs, f: FollowFeed): List<String> =
    if (everyMs(p.every) == Long.MAX_VALUE) emptyList() else p.artists.filter { artistKey(it) !in f.asked }

/** How far back a release still counts as new. */
const val NEW_DAYS = 90

/** How long a song found by name stays. */
private const val KEEP_DAYS = 45
private const val DAY = 86_400_000L

private fun dayOf(date: String): LocalDate = runCatching { LocalDate.parse(date) }.getOrDefault(LocalDate.ofEpochDay(0))

private val GUESTS = Regex("\\s*[(\\[]\\s*(feat|ft|featuring|with)\\b[^)\\]]*[)\\]]", RegexOption.IGNORE_CASE)
private val GUESTS_AT_END = Regex("\\s+(feat|ft)\\.?\\s.*$", RegexOption.IGNORE_CASE)

/** A title without its guests: "Low Tide (feat. Okon)" and "Low Tide" are one song. */
fun plainTitle(title: String): String = title.replace(GUESTS, "").replace(GUESTS_AT_END, "").trim()

private fun releaseKey(x: NewSong) = "new:${artistKey(x.artist)}:${songKey(plainTitle(x.title))}"

/** The result that is this song: by the artist, with the same name, and about as long. */
fun matchHit(song: NewSong, hits: List<ExternalHit>): ExternalHit? {
    val want = songKey(plainTitle(song.title))
    return hits.firstOrNull { h ->
        val a = h.duration_ms ?: 0
        val b = song.duration_ms ?: 0
        isBy(song.artist, h.artist, h.title) &&
            listOf(h.title, songOf(h.title, h.artist).first).any { songKey(plainTitle(it)) == want } &&
            (a <= 0 || b <= 0 || kotlin.math.abs(a - b) <= 45_000)
    }
}

/** What was there and what a look just found, as one list, newest release first, each song once. */
fun mergeFeed(old: List<FollowItem>, fresh: List<FollowItem>, now: Long, today: LocalDate = LocalDate.now()): List<FollowItem> {
    val by = LinkedHashMap<String, FollowItem>()
    for (x in old + fresh) {
        val was = by[x.key]
        by[x.key] = if (was == null) x else x.copy(found = was.found, ext = x.ext ?: was.ext)
    }
    val (released, others) = by.values.partition { it.song != null }
    return (
        released.filter { ChronoUnit.DAYS.between(dayOf(it.song!!.date), today) <= NEW_DAYS }
            .sortedByDescending { it.song!!.date }
            // One song by two artists on the list.
            .distinctBy { "${it.song!!.url}|${songKey(plainTitle(it.song.title))}" } +
            // These are only new to FluidMusic, so they come after.
            others.filter { now - it.found <= KEEP_DAYS * DAY }.sortedByDescending { it.found }
        ).take(300)
}

/** "Today", "3 days ago", "2 weeks ago" or "Oct 3". */
fun releasedLine(date: String, today: LocalDate = LocalDate.now()): String {
    val d = ChronoUnit.DAYS.between(dayOf(date), today)
    return when {
        d <= 0 -> "Today"
        d == 1L -> "Yesterday"
        d < 7 -> "$d days ago"
        d < 35 -> "${d / 7} week${if (d < 14) "" else "s"} ago"
        else -> dayOf(date).format(DateTimeFormatter.ofPattern("MMM d"))
    }
}

class Following(private val s: AppState) {
    var feed by mutableStateOf(load())
        private set
    var checking by mutableStateOf(false)
        private set

    private fun load(): FollowFeed = s.readFile(FILE)?.let { runCatching { json.decodeFromString(FollowFeed.serializer(), it) }.getOrNull() } ?: FollowFeed()

    private fun save(f: FollowFeed) {
        feed = f
        runCatching { s.writeFile(FILE, json.encodeToString(FollowFeed.serializer(), f)) }
    }

    val prefs: FollowPrefs get() = s.settings.follow

    fun isFollowing(name: String): Boolean = artistKey(name).let { k -> prefs.artists.any { artistKey(it) == k } }

    fun follow(name: String) = setPrefs { it.withArtist(name) }
    fun hide(name: String) = setPrefs { it.withoutArtist(name) }
    fun toggle(name: String) = if (isFollowing(name)) hide(name) else follow(name)

    private fun services(p: FollowPrefs) = p.sources.filter { it != "free" && s.settings.inSearch(it) }.toSet()

    /** Whether one of the chosen services is on, so new songs can be looked up and played. */
    val canLook: Boolean get() = services(prefs).isNotEmpty()

    /** Adds the artists you like to the list, when that's on. */
    private fun addLiked() {
        if (s.active == null || s.active?.preview == true || !canLook) return
        val p = prefs
        val next = p.withLiked(likedArtists(s.visibleTracks, { s.viewData.plays?.get(s.trackKey(it)) ?: 0 }, s::isLiked))
        if (next != p) setPrefs { next }
    }

    fun setPrefs(f: (FollowPrefs) -> FollowPrefs) = s.updateSettings { it.copy(follow = f(it.follow)) }

    /** Your copy of a new release's song, if you have one. */
    private fun mine(owned: OwnedIndex, x: NewSong) = owned.copyOf(null, plainTitle(x.title), x.artist, x.duration_ms)

    /** Songs to show: ones you still don't have, newest first, from artists still on the list. */
    fun items(owned: OwnedIndex): List<FollowItem> {
        val follow = prefs.artists.map { artistKey(it) }.toSet()
        return feed.items.filter { x ->
            artistKey(x.artist) in follow &&
                x.song?.let { mine(owned, it) } == null &&
                (x.ext?.let { owned.copyOf(it) } ?: x.free?.let { owned.copyOf(null, it.title, it.artist, it.duration_ms) }) == null
        }
    }

    /** The photo Deezer has of an artist on the list. */
    fun photo(name: String): String? = if (s.inDecoy) null else feed.pictures?.get(artistKey(name))

    /** Looks for new songs by the artists on the list, or only the ones just added when it isn't due. [force] looks at everyone. */
    suspend fun check(force: Boolean = false) {
        val api = s.api ?: return
        if (checking || s.inDecoy) return
        addLiked()
        val all = prefs
        val now = System.currentTimeMillis()
        // A list from an older version has no photos yet: look once to get them.
        val whole = force || followDue(now, if (feed.pictures == null) 0 else feed.checked, all)
        val list = if (whole) all.artists else justAdded(all, feed)
        if (list.isEmpty()) return
        checking = true
        try {
            val f = feed
            val ext = services(all)
            val rel = if (ext.isEmpty()) NewSongs(unknown = list) else newReleases(api, list)
            // No answer at all (offline, or a busy server): keep what's there and try again later.
            if (rel.failed.size == list.size) return

            // Artists Deezer doesn't know: whatever their name finds that wasn't there last time.
            val seen = f.seen.toMutableSet()
            val fresh = mutableListOf<FollowItem>()
            for ((artist, x) in byName(api, rel.unknown, ext, "free" in all.sources && s.settings.usable(ServiceIds.FREE))) {
                val item = when (x) {
                    is ExternalHit -> FollowItem(sourceKey(x.url) ?: "${x.service}:${x.id}", artist, now, ext = x)
                    is Suggestion -> FollowItem("free:${artistKey(x.artist)}:${artistKey(x.title)}", artist, now, free = x)
                    else -> continue
                }
                if (seen.add(item.key) && artistKey(artist) in f.known) fresh.add(item)
            }
            val noDates = rel.unknown.map { artistKey(it) }.toSet()
            val answered = list.map { artistKey(it) } - rel.failed.map { artistKey(it) }.toSet()

            // Songs found by name for an artist Deezer does know are old ones, from before it was asked.
            val dated = answered.toSet() - noDates
            val kept = f.items.filter { it.song != null || artistKey(it.artist) !in dated }
            val released = rel.songs.map { FollowItem(releaseKey(it), it.artist, now, song = it) }
            save(
                FollowFeed(
                    checked = if (whole) now else f.checked,
                    items = findPlayable(api, mergeFeed(kept, released + fresh, now), ext),
                    seen = seen.toList().takeLast(5000),
                    known = (f.known + noDates).distinct().takeLast(500),
                    asked = (f.asked + answered).distinct().takeLast(500),
                    pictures = (f.pictures ?: emptyMap()) + rel.pictures.mapKeys { artistKey(it.key) },
                ),
            )
        } finally {
            checking = false
        }
    }

    /** What the artists released lately. An older server can't say, so then they're all unknown. */
    private suspend fun newReleases(api: Api, artists: List<String>): NewSongs {
        var out = NewSongs()
        for (some in artists.chunked(10)) {
            try {
                val r = api.externalReleases(some, NEW_DAYS)
                logLookups(r.lookups)
                out = NewSongs(out.songs + r.songs, out.unknown + r.unknown, out.failed + r.failed, out.pictures + r.pictures)
            } catch (e: ApiException) {
                if (e.status == 404 || e.status == 405) return NewSongs(unknown = artists)
                out = out.copy(failed = out.failed + some)
            }
        }
        return out
    }

    /** Songs by each artist on the chosen services, by name. */
    private suspend fun byName(api: Api, artists: List<String>, ext: Set<String>, free: Boolean): List<Pair<String, Any>> {
        val gate = Semaphore(3)
        return coroutineScope {
            artists.map { name ->
                async {
                    gate.withPermit {
                        val out = mutableListOf<Pair<String, Any>>()
                        val req = if (ext.isEmpty()) null else s.settings.externalRequest(name, 20, ext)
                        if (req != null) runCatching { api.externalSearch(req) }.getOrNull()?.let { r ->
                            logLookups(r.lookups)
                            r.results.filter { isBy(name, it.artist, it.title) }.forEach { out.add(name to it) }
                        }
                        if (free) runCatching { api.searchFree(name) }.getOrNull()?.let { r ->
                            logLookups(r.lookups)
                            r.suggestions.filter { isBy(name, it.artist, it.title) }.forEach { out.add(name to it) }
                        }
                        out
                    }
                }
            }.awaitAll().flatten()
        }
    }

    /** Finds where the new releases play. One that isn't there yet is looked up again next time. */
    private suspend fun findPlayable(api: Api, items: List<FollowItem>, ext: Set<String>): List<FollowItem> {
        if (ext.isEmpty()) return items
        val owned = s.owned
        val todo = items.filter { x -> x.ext == null && x.song != null && mine(owned, x.song) == null }.take(FIND_AT_ONCE).map { it.key }.toSet()
        val gate = Semaphore(3)
        return coroutineScope {
            items.map { x ->
                async {
                    val song = x.song
                    if (song == null || x.key !in todo) return@async x
                    val req = s.settings.externalRequest("${song.artist} ${plainTitle(song.title)}", 8, ext) ?: return@async x
                    gate.withPermit {
                        val r = runCatching { api.externalSearch(req) }.getOrNull() ?: return@withPermit x
                        logLookups(r.lookups)
                        x.copy(ext = matchHit(song, r.results))
                    }
                }
            }.awaitAll()
        }
    }

    private fun logLookups(lookups: List<Lookup>) = org.fluidmusic.android.playback.Playback.discovery?.log(lookups)

    companion object {
        const val FILE = "follow-feed.json"

        /** The most new releases looked up on the services in one go; the rest wait for the next look. */
        const val FIND_AT_ONCE = 40
    }
}
