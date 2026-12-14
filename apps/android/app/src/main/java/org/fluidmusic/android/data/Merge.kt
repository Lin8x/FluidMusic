package org.fluidmusic.android.data

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlin.math.abs

// Conflict-free merging of profile data between devices. Same rules as
// apps/desktop/src/lib/merge.ts: each like, playlist and the settings carry a
// timestamp; positive = set at t, negative = removed at |t|; later wins.
//
// Radio favourites and followed podcasts work like likes, keyed by the
// station's uuid and the podcast's feed URL:
//   - the clock entry with the larger |t| wins (on a tie, the removal wins);
//   - an item is kept unless its winning clock entry is negative;
//   - when both devices have the item, the copy from the device whose clock
//     entry is newer is kept (on a tie, the one whose JSON sorts last);
//   - the list is ordered by added_at, newest first, then by key.
// Episode progress is a union where the larger `at` wins (on a tie: done
// beats not done, then the larger pos_s). Progress is never deleted.

@kotlinx.serialization.Serializable
data class SyncedProfile(val name: String, val color: String, val photo: String? = null, val t: Double = 0.0)

@kotlinx.serialization.Serializable
data class SyncedData(
    val v: Int = 1,
    val settings: Settings = Settings(),
    val likes: List<String> = emptyList(),
    val playlists: List<Playlist> = emptyList(),
    val clock: Clock = Clock(),
    val profile: SyncedProfile,
    val stations: List<SavedStation>? = null,
    val podcasts: List<PodcastSub>? = null,
    val episodes: Map<String, EpisodeProgress>? = null,
    val history: List<HistoryEntry>? = null,
    val history_cleared_at: Long? = null,
)

private fun newer(a: Double?, b: Double?) = abs(a ?: 0.0) >= abs(b ?: 0.0)

private fun <T> keyedStamp(was: List<T>?, now: List<T>?, key: (T) -> String, into: Map<String, Double>?, t: Double): Map<String, Double> {
    val out = (into ?: emptyMap()).toMutableMap()
    val mb = (was ?: emptyList()).associateBy(key)
    val ma = (now ?: emptyList()).associateBy(key)
    ma.forEach { (k, x) -> if (mb[k] != x) out[k] = t }
    mb.keys.filter { it !in ma }.forEach { out[it] = -t }
    return out
}

fun stamp(clock: Clock, before: ProfileData, after: ProfileData, t: Double): Clock {
    val likes = clock.likes.toMutableMap()
    val was = before.likes.toSet()
    val now = after.likes.toSet()
    now.filter { it !in was }.forEach { likes[it] = t }
    was.filter { it !in now }.forEach { likes[it] = -t }
    val pls = clock.playlists.toMutableMap()
    val pb = before.playlists.associateBy { it.id }
    val pa = after.playlists.associateBy { it.id }
    pa.forEach { (id, p) -> if (pb[id] != p) pls[id] = t }
    pb.keys.filter { it !in pa }.forEach { pls[it] = -t }
    val st = if (before.settings != after.settings) t else clock.settings
    val stations = if (before.stations != after.stations || clock.stations != null) keyedStamp(before.stations, after.stations, { it.uuid }, clock.stations, t) else null
    val podcasts = if (before.podcasts != after.podcasts || clock.podcasts != null) keyedStamp(before.podcasts, after.podcasts, { it.feed }, clock.podcasts, t) else null
    return Clock(likes, pls, st, stations, podcasts)
}

/** Picks the winning clock entry: larger |t|; on a tie, the removal. */
private fun winner(x: Double?, y: Double?): Double? {
    if (x == null) return y
    if (y == null) return x
    if (abs(x) != abs(y)) return if (abs(x) > abs(y)) x else y
    return minOf(x, y)
}

private fun jsNum(v: Number?) = if (v == null) JsonNull else JsonPrimitive(v)

/** The item as the web app's JSON.stringify writes it (same keys, order and nulls), for tie-breaks. */
fun canonical(s: SavedStation): String = buildJsonObject {
    put("uuid", JsonPrimitive(s.uuid)); put("name", JsonPrimitive(s.name))
    put("tags", JsonArray(s.tags.map(::JsonPrimitive)))
    put("country", JsonPrimitive(s.country)); put("codec", JsonPrimitive(s.codec)); put("bitrate", jsNum(s.bitrate))
    put("homepage", JsonPrimitive(s.homepage)); put("added_at", JsonPrimitive(s.added_at))
}.toString()

fun canonical(p: PodcastSub): String = buildJsonObject {
    put("feed", JsonPrimitive(p.feed)); put("title", JsonPrimitive(p.title)); put("author", JsonPrimitive(p.author))
    put("added_at", JsonPrimitive(p.added_at))
}.toString()

data class Keyed<T>(val list: List<T>, val clock: Map<String, Double>)

/** Merges two keyed lists (stations or podcasts) with their clocks. See the rules at the top. */
fun <T> mergeKeyed(
    a: List<T>,
    b: List<T>,
    ca: Map<String, Double>,
    cb: Map<String, Double>,
    key: (T) -> String,
    addedAt: (T) -> Long,
    json: (T) -> String,
): Keyed<T> {
    val clock = LinkedHashMap<String, Double>()
    for (k in LinkedHashSet(ca.keys + cb.keys)) clock[k] = winner(ca[k], cb[k])!!
    val ma = a.associateBy(key)
    val mb = b.associateBy(key)
    val out = mutableListOf<T>()
    for (k in LinkedHashSet(ma.keys + mb.keys)) {
        val t = clock[k]
        if (t != null && t < 0) continue
        val xa = ma[k]
        val xb = mb[k]
        out += if (xa != null && xb != null) {
            val ta = abs(ca[k] ?: 0.0)
            val tb = abs(cb[k] ?: 0.0)
            if (ta != tb) (if (ta > tb) xa else xb) else if (json(xa) >= json(xb)) xa else xb
        } else (xa ?: xb)!!
    }
    out.sortWith(compareByDescending<T> { addedAt(it) }.thenBy { key(it) })
    return Keyed(out, clock)
}

fun mergeStations(a: List<SavedStation>, b: List<SavedStation>, ca: Map<String, Double>, cb: Map<String, Double>) =
    mergeKeyed(a, b, ca, cb, { it.uuid }, { it.added_at }, ::canonical)

fun mergePodcasts(a: List<PodcastSub>, b: List<PodcastSub>, ca: Map<String, Double>, cb: Map<String, Double>) =
    mergeKeyed(a, b, ca, cb, { it.feed }, { it.added_at }, ::canonical)

/** Merges episode progress: the newest `at` wins; on a tie, done, then the larger position. */
fun mergeEpisodes(a: Map<String, EpisodeProgress>?, b: Map<String, EpisodeProgress>?): Map<String, EpisodeProgress> {
    val x0 = a ?: emptyMap()
    val y0 = b ?: emptyMap()
    val out = LinkedHashMap<String, EpisodeProgress>()
    for (k in LinkedHashSet(x0.keys + y0.keys)) {
        val x = x0[k]
        val y = y0[k]
        out[k] = when {
            x == null || y == null -> (x ?: y)!!
            x.at != y.at -> if (x.at > y.at) x else y
            x.done != y.done -> if (x.done) x else y
            else -> if (x.pos_s >= y.pos_s) x else y
        }
    }
    return out
}

fun merge(a: SyncedData, b: SyncedData): SyncedData {
    val likeClock = (a.clock.likes.keys + b.clock.likes.keys).associateWith { k ->
        if (newer(a.clock.likes[k], b.clock.likes[k])) a.clock.likes[k]!! else b.clock.likes[k]!!
    }
    val liked = LinkedHashSet<String>()
    (a.likes + b.likes).forEach { k -> val t = likeClock[k]; if (t == null || t > 0) liked.add(k) }
    likeClock.forEach { (k, t) -> if (t > 0) liked.add(k) }
    val likes = liked.sortedByDescending { abs(likeClock[it] ?: 0.0) }

    val plClock = (a.clock.playlists.keys + b.clock.playlists.keys).associateWith { id ->
        if (newer(a.clock.playlists[id], b.clock.playlists[id])) a.clock.playlists[id]!! else b.clock.playlists[id]!!
    }
    val byId = LinkedHashMap<String, Playlist>()
    for ((src, other) in listOf(a to b, b to a)) {
        for (p in src.playlists) {
            if (p.id in byId) continue
            val t = plClock[p.id]
            if (t != null && t < 0) continue
            val inOther = other.playlists.firstOrNull { it.id == p.id }
            val pick = if (inOther != null && !newer(src.clock.playlists[p.id], other.clock.playlists[p.id])) inOther else p
            byId[p.id] = pick
        }
    }
    val st = mergeStations(a.stations ?: emptyList(), b.stations ?: emptyList(), a.clock.stations ?: emptyMap(), b.clock.stations ?: emptyMap())
    val pc = mergePodcasts(a.podcasts ?: emptyList(), b.podcasts ?: emptyList(), a.clock.podcasts ?: emptyMap(), b.clock.podcasts ?: emptyMap())
    val hist = mergeHistory(a.history, b.history, a.history_cleared_at, b.history_cleared_at)
    return SyncedData(
        settings = if (a.clock.settings >= b.clock.settings) a.settings else b.settings,
        likes = likes,
        playlists = byId.values.toList(),
        clock = Clock(likeClock, plClock, maxOf(a.clock.settings, b.clock.settings), st.clock, pc.clock),
        profile = if (a.profile.t >= b.profile.t) a.profile else b.profile,
        stations = st.list,
        podcasts = pc.list,
        episodes = mergeEpisodes(a.episodes, b.episodes),
        history = hist.first,
        history_cleared_at = hist.second,
    )
}
