package org.fluidmusic.android.data

import kotlin.math.abs

// Conflict-free merging of profile data between devices. Same rules as
// apps/desktop/src/lib/merge.ts: each like, playlist and the settings carry a
// timestamp; positive = set at t, negative = removed at |t|; later wins.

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
)

private fun newer(a: Double?, b: Double?) = abs(a ?: 0.0) >= abs(b ?: 0.0)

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
    return Clock(likes, pls, st)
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
    return SyncedData(
        settings = if (a.clock.settings >= b.clock.settings) a.settings else b.settings,
        likes = likes,
        playlists = byId.values.toList(),
        clock = Clock(likeClock, plClock, maxOf(a.clock.settings, b.clock.settings)),
        profile = if (a.profile.t >= b.profile.t) a.profile else b.profile,
    )
}
