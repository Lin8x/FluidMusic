package org.fluidmusic.android.data

import kotlinx.serialization.Serializable
import java.security.SecureRandom

// Listening history: one entry per play that counted (30 seconds, or half the
// song if that's sooner). It is saved encrypted with the profile, syncs between
// your devices and feeds Rewind. Same JSON and merge rules as the desktop app
// (apps/desktop/src/lib/history.ts):
//   "history": [{ "id", "track_id", "title", "artist", "album", "at", "ms_played" }],
//   "history_cleared_at": ms
//   - union by id; the same id on both sides: the larger ms_played wins
//     (on a tie, the copy whose JSON sorts last);
//   - history_cleared_at: the larger of the two, and every entry with
//     at <= history_cleared_at is dropped;
//   - newest first (by at, then id), at most HISTORY_MAX.

@Serializable
data class HistoryEntry(
    /** Random, made when the play counted. */
    val id: String,
    /** The library song, or null for things that aren't (suggestions, radio, podcast episodes). */
    val track_id: Long? = null,
    val title: String? = null,
    val artist: String? = null,
    val album: String? = null,
    /** When the play started, in milliseconds since 1970. */
    val at: Long,
    /** How long it was listened to, in milliseconds. */
    val ms_played: Long = 0,
)

const val HISTORY_MAX = 5000
const val COUNT_AFTER_S = 30.0

fun countsAsPlay(playedS: Double, durationS: Double): Boolean =
    playedS >= COUNT_AFTER_S || (durationS > 0 && playedS >= durationS / 2)

private val historyOrder = compareByDescending<HistoryEntry> { it.at }.thenBy { it.id }

/** Newest first, nothing at or before [clearedAt], at most [HISTORY_MAX]. */
fun tidyHistory(list: List<HistoryEntry>, clearedAt: Long = 0): List<HistoryEntry> =
    list.filter { it.at > clearedAt }.sortedWith(historyOrder).take(HISTORY_MAX)

/** The JSON the desktop app compares on a tie (keys in the same order). */
private fun sortKey(e: HistoryEntry) = json.encodeToString(HistoryEntry.serializer(), e)

/** Merges two devices' history. Returns the list and the clear time to keep. */
fun mergeHistory(a: List<HistoryEntry>?, b: List<HistoryEntry>?, clearedA: Long?, clearedB: Long?): Pair<List<HistoryEntry>, Long> {
    val cleared = maxOf(clearedA ?: 0, clearedB ?: 0)
    val byId = LinkedHashMap<String, HistoryEntry>()
    for (e in (a ?: emptyList()) + (b ?: emptyList())) {
        val have = byId[e.id]
        byId[e.id] = when {
            have == null -> e
            e.ms_played != have.ms_played -> if (e.ms_played > have.ms_played) e else have
            sortKey(e) > sortKey(have) -> e
            else -> have
        }
    }
    return tidyHistory(byId.values.toList(), cleared) to cleared
}

private val random = SecureRandom()

fun newHistoryId(): String {
    val b = ByteArray(12)
    random.nextBytes(b)
    return b.joinToString("") { "%02x".format(it) }
}

fun entryFor(t: Track, at: Long, msPlayed: Long, id: String = newHistoryId()) = HistoryEntry(
    id = id,
    track_id = if (t.isLibrary) t.id else null,
    title = t.title,
    artist = t.podcast?.show ?: t.artist ?: t.album_artist,
    album = t.album,
    at = at,
    ms_played = msPlayed.coerceAtLeast(0),
)

/** Adds a play (newest first), keeping the newest [HISTORY_MAX]. */
fun addEntry(list: List<HistoryEntry>?, e: HistoryEntry, clearedAt: Long = 0): List<HistoryEntry> {
    if (e.at <= clearedAt) return list ?: emptyList()
    return tidyHistory(listOf(e) + (list ?: emptyList()).filter { it.id != e.id }, clearedAt)
}

/** Updates how long a play was listened to (only ever upwards), or null when nothing changes. */
fun setPlayed(list: List<HistoryEntry>?, id: String, ms: Long): List<HistoryEntry>? {
    val l = list ?: return null
    val i = l.indexOfFirst { it.id == id }
    if (i < 0 || l[i].ms_played >= ms) return null
    return l.toMutableList().also { it[i] = l[i].copy(ms_played = ms) }
}

/**
 * Follows what plays and decides when a play counts. Only time actually
 * listened counts: seeking ahead doesn't.
 */
class ListenTracker(
    private val now: () -> Long,
    /** Called once when the current play counts; returns the entry id, or null when it wasn't saved. */
    private val counted: (Track, Long, Long) -> String?,
    /** The play goes on: save how long it's been listened to. */
    private val played: (String, Long) -> Unit,
) {
    private class Cur(val t: Track, val at: Long) {
        var played = 0.0
        var last: Double? = null
        var id: String? = null
    }

    private var cur: Cur? = null

    val playedS get() = cur?.played ?: 0.0

    fun start(t: Track?) {
        end()
        cur = t?.let { Cur(it, now()) }
    }

    fun isFor(t: Track?) = cur?.t?.let { it.id == t?.id && it.podcast?.guid == t?.podcast?.guid && it.radio == t?.radio } ?: (t == null)

    /** The play position moved to [pos] seconds. */
    fun progress(pos: Double, durationS: Double) {
        val c = cur ?: return
        c.last?.let { last ->
            val d = pos - last
            // Ordinary playback moves a fraction of a second at a time; bigger jumps are seeks.
            if (d > 0 && d < 3) c.played += d
        }
        c.last = pos
        if (c.id == null && countsAsPlay(c.played, durationS)) {
            c.id = counted(c.t, c.at, (c.played * 1000).toLong()) ?: ""
        }
    }

    /** Paused: save the time so far, and don't count the gap when it resumes. */
    fun pause() {
        val c = cur ?: return
        c.last = null
        c.id?.takeIf { it.isNotEmpty() }?.let { played(it, (c.played * 1000).toLong()) }
    }

    fun end() {
        cur?.id?.takeIf { it.isNotEmpty() }?.let { played(it, (cur!!.played * 1000).toLong()) }
        cur = null
    }
}
