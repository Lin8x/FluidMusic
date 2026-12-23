package org.fluidmusic.android.data

import java.time.Instant
import java.time.ZoneId
import kotlin.math.roundToInt

// Rewind: your year in music, worked out on this device from your listening
// history. Nothing is uploaded. Same numbers as the desktop app
// (apps/desktop/src/lib/rewind.ts).

data class RewindSong(val title: String, val artist: String, val trackId: Long?, val plays: Int, val minutes: Int)

data class RewindCount(
    val name: String,
    val plays: Int,
    val minutes: Int,
    /** A song to take a cover from, when there is one. */
    val trackId: Long?,
    /** For albums: who made it. */
    val artist: String? = null,
)

enum class ListeningStyle { Night, Morning, Daytime, Evening }

data class Rewind(
    val year: Int,
    val plays: Int,
    val minutes: Int,
    val songs: Int,
    val artists: Int,
    val topSongs: List<RewindSong>,
    val topArtists: List<RewindCount>,
    val topAlbums: List<RewindCount>,
    val topGenres: List<RewindCount>,
    /** Minutes listened in each month, January first. */
    val months: List<Int>,
    /** 0-11, or -1 with no plays. */
    val peakMonth: Int,
    val style: ListeningStyle,
    /** Share of plays (0-1) in that part of the day. */
    val styleShare: Double,
)

private fun local(at: Long, zone: ZoneId) = Instant.ofEpochMilli(at).atZone(zone)

/** Years that have plays, newest first (local time). */
fun rewindYears(history: List<HistoryEntry>, zone: ZoneId = ZoneId.systemDefault()): List<Int> =
    history.map { local(it.at, zone).year }.distinct().sortedDescending()

fun partOfDay(hour: Int): ListeningStyle = when {
    hour >= 21 || hour < 5 -> ListeningStyle.Night
    hour < 11 -> ListeningStyle.Morning
    hour < 17 -> ListeningStyle.Daytime
    else -> ListeningStyle.Evening
}

private fun firstGenre(g: String?): String? = g?.split(',', ';', '/')?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }

private class Acc(val name: String, val artist: String?, var trackId: Long?) {
    var plays = 0
    var minutes = 0.0
}

private fun top(m: Map<String, Acc>, n: Int): List<Acc> =
    m.values.sortedWith(compareByDescending<Acc> { it.plays }.thenByDescending { it.minutes }.thenBy { it.name }).take(n)

/** Builds the year's summary. [genreOf] and [artistsOf] give a library song's genre and artists (history doesn't store them). */
fun buildRewind(
    history: List<HistoryEntry>,
    year: Int,
    genreOf: (Long) -> String? = { null },
    n: Int = 5,
    zone: ZoneId = ZoneId.systemDefault(),
    artistsOf: (Long) -> List<String> = { emptyList() },
): Rewind {
    val plays = history.filter { local(it.at, zone).year == year }
    val months = DoubleArray(12)
    val songs = LinkedHashMap<String, Acc>()
    val songArtist = HashMap<String, String>()
    val artists = LinkedHashMap<String, Acc>()
    val albums = LinkedHashMap<String, Acc>()
    val genres = LinkedHashMap<String, Acc>()
    val parts = IntArray(4)
    var ms = 0L
    for (e in plays) {
        val d = local(e.at, zone)
        val min = e.ms_played / 60000.0
        ms += e.ms_played
        months[d.monthValue - 1] += min
        parts[partOfDay(d.hour).ordinal]++
        val title = e.title?.trim()?.takeIf { it.isNotEmpty() } ?: "Unknown song"
        val artist = e.artist?.trim()?.takeIf { it.isNotEmpty() } ?: "Unknown artist"
        val sk = e.track_id?.let { "#$it" } ?: "${title.lowercase()}|${artist.lowercase()}"
        songs.getOrPut(sk) { Acc(title, null, e.track_id) }.apply { this.plays++; minutes += min }
        songArtist[sk] = songArtist[sk] ?: artist
        // A play counts for everyone the song is by; its album is the first one's.
        val by = e.track_id?.let(artistsOf)?.takeIf { it.isNotEmpty() } ?: listOf(artist)
        for (name in by) {
            artists.getOrPut(name.lowercase()) { Acc(name, null, e.track_id) }.apply { this.plays++; minutes += min; if (trackId == null) trackId = e.track_id }
        }
        e.album?.trim()?.takeIf { it.isNotEmpty() }?.let { album ->
            albums.getOrPut("${album.lowercase()}|${by.first().lowercase()}") { Acc(album, by.first(), e.track_id) }
                .apply { this.plays++; minutes += min; if (trackId == null) trackId = e.track_id }
        }
        e.track_id?.let(genreOf)?.let(::firstGenre)?.let { g ->
            genres.getOrPut(g.lowercase()) { Acc(g, null, e.track_id) }.apply { this.plays++; minutes += min }
        }
    }
    val counts = { m: Map<String, Acc> -> top(m, n).map { RewindCount(it.name, it.plays, it.minutes.roundToInt(), it.trackId, it.artist) } }
    val topSongs = songs.entries
        .sortedWith(compareByDescending<Map.Entry<String, Acc>> { it.value.plays }.thenByDescending { it.value.minutes }.thenBy { it.value.name })
        .take(n)
        .map { (k, a) -> RewindSong(a.name, songArtist[k] ?: "Unknown artist", a.trackId, a.plays, a.minutes.roundToInt()) }
    val peak = if (plays.isEmpty()) -1 else months.indices.maxBy { months[it] }
    val styleIdx = parts.indices.maxBy { parts[it] }
    return Rewind(
        year = year,
        plays = plays.size,
        minutes = (ms / 60000.0).roundToInt(),
        songs = songs.size,
        artists = artists.size,
        topSongs = topSongs,
        topArtists = counts(artists),
        topAlbums = counts(albums),
        topGenres = counts(genres),
        months = months.map { it.roundToInt() },
        peakMonth = peak,
        style = ListeningStyle.entries[styleIdx],
        styleShare = if (plays.isEmpty()) 0.0 else parts[styleIdx].toDouble() / plays.size,
    )
}
