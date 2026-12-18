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

// Artists you follow, and "New from artists you follow": now and then (daily
// by default, never each time the app opens) FluidMusic looks for songs by
// them on the services you pick, keeps the ones you don't have, and shows
// them on Home. Refresh looks right away. Only the artists' names are sent,
// through your server. The same rules as the desktop app's following.ts; the
// list of artists syncs with your profile's settings.

val FOLLOW_EVERY = listOf("Every 6 hours", "Daily", "Every 3 days", "Weekly", "Only when I refresh")
val FOLLOW_SOURCES = listOf("youtube" to "YouTube", "soundcloud" to "SoundCloud", "spotify" to "Spotify", "free" to "Free music")

@Serializable
data class FollowPrefs(
    val artists: List<String> = emptyList(),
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

@Serializable
data class FollowItem(val key: String, val artist: String, val found: Long, val ext: ExternalHit? = null, val free: Suggestion? = null)

@Serializable
data class FollowFeed(val checked: Long = 0, val items: List<FollowItem> = emptyList(), val seen: List<String> = emptyList())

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

    fun toggle(name: String) {
        val k = artistKey(name)
        s.updateSettings { st ->
            val a = st.follow.artists
            st.copy(follow = st.follow.copy(artists = if (a.any { artistKey(it) == k }) a.filter { artistKey(it) != k } else a + name.trim()))
        }
    }

    fun setPrefs(f: (FollowPrefs) -> FollowPrefs) = s.updateSettings { it.copy(follow = f(it.follow)) }

    /** Songs to show: ones you still don't have, newest first, from artists you still follow. */
    fun items(owned: OwnedIndex): List<FollowItem> {
        val follow = prefs.artists.map { artistKey(it) }.toSet()
        return feed.items.filter { x ->
            artistKey(x.artist) in follow &&
                (x.ext?.let { owned.copyOf(it) } ?: x.free?.let { owned.copyOf(null, it.title, it.artist, it.duration_ms) }) == null
        }
    }

    /** Looks for new songs by the artists you follow. [force] looks even when it isn't due. */
    suspend fun check(force: Boolean = false) {
        val api = s.api ?: return
        val p = prefs
        if (checking || s.inDecoy || p.artists.isEmpty()) return
        if (!force && !followDue(System.currentTimeMillis(), feed.checked, p)) return
        checking = true
        try {
            val ext = p.sources.filter { it != "free" && s.settings.inSearch(it) }.toSet()
            val free = "free" in p.sources && s.settings.usable(ServiceIds.FREE)
            val gate = Semaphore(3)
            val found = coroutineScope {
                p.artists.map { name ->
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
            val now = System.currentTimeMillis()
            val f = feed
            val seen = f.seen.toMutableSet()
            val fresh = mutableListOf<FollowItem>()
            for ((artist, x) in found) {
                val item = when (x) {
                    is ExternalHit -> FollowItem(sourceKey(x.url) ?: "${x.service}:${x.id}", artist, now, ext = x)
                    is Suggestion -> FollowItem("free:${artistKey(x.artist)}:${artistKey(x.title)}", artist, now, free = x)
                    else -> continue
                }
                if (seen.add(item.key)) fresh.add(item)
            }
            val keepFrom = now - KEEP_DAYS * 86_400_000L
            save(FollowFeed(now, (fresh + f.items.filter { it.found >= keepFrom }).take(300), seen.toList().takeLast(5000)))
        } finally {
            checking = false
        }
    }

    private fun logLookups(lookups: List<Lookup>) = org.fluidmusic.android.playback.Playback.discovery?.log(lookups)

    companion object {
        const val FILE = "follow-feed.json"
        const val KEEP_DAYS = 45
    }
}
