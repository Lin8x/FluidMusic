package org.fluidmusic.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Lenient JSON shared by the app: unknown fields from newer servers are ignored. */
val json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = true
}

@Serializable
data class Track(
    val id: Long,
    val album_id: Long? = null,
    val artist_id: Long? = null,
    val title: String? = null,
    val artist: String? = null,
    val album: String? = null,
    val album_artist: String? = null,
    val track_no: Int? = null,
    val disc_no: Int? = null,
    val year: Int? = null,
    val genre: String? = null,
    val duration_ms: Long = 0,
    val codec: String = "",
    val sample_rate: Int? = null,
    val bit_depth: Int? = null,
    val bitrate: Int? = null,
    /** Set for songs suggested by discovery (not in your library). */
    val external: ExternalSong? = null,
) {
    val displayTitle get() = title ?: "Unknown song"
    val displayArtist get() = artist ?: album_artist ?: "Unknown artist"
}

@Serializable
data class ExternalSong(val id: String, val source: String, val license: String, val page: String? = null, val because: String, val has_cover: Boolean = false)

@Serializable
data class Suggestion(
    val id: String,
    val title: String,
    val artist: String,
    val source: String,
    val license: String,
    val duration_ms: Long = 0,
    val page: String? = null,
    val genres: List<String> = emptyList(),
    val because: String = "",
    val has_cover: Boolean = false,
) {
    /** A playable track with a stable negative id. */
    fun toTrack() = Track(
        id = -((id.hashCode().toLong() and 0x7fffffff) + 1), title = title, artist = artist, genre = genres.firstOrNull(),
        duration_ms = duration_ms, codec = "MP3", external = ExternalSong(id, source, license, page, because, has_cover),
    )
}

@Serializable
data class Lookup(val at: Long, val to: String, val what: String)

@Serializable
data class DiscoveryResult(val suggestions: List<Suggestion> = emptyList(), val lookups: List<Lookup> = emptyList())

@Serializable
data class PlayerState(
    val track_id: Long? = null,
    val title: String? = null,
    val artist: String? = null,
    val position_ms: Long = 0,
    val duration_ms: Long = 0,
    val playing: Boolean = false,
    val volume: Float = 1f,
)

@Serializable
data class RemotePlayer(val id: String, val name: String, val kind: String, val state: PlayerState = PlayerState(), val seen_secs_ago: Long = 0)

@Serializable
data class LogEntry(val at: Double, val to: String, val what: String)

@Serializable
data class Album(
    val id: Long,
    val title: String,
    val album_artist: String? = null,
    val album_artist_id: Long? = null,
    val year: Int? = null,
    val track_count: Int = 0,
    val duration_ms: Long = 0,
    val cover_track_id: Long? = null,
)

@Serializable
data class Artist(val id: Long, val name: String, val album_count: Int = 0, val track_count: Int = 0)

@Serializable
data class AlbumDetail(val album: Album, val tracks: List<Track>)

@Serializable
data class ArtistDetail(val artist: Artist, val albums: List<Album>, val tracks: List<Track>)

@Serializable
data class SearchResults(
    val tracks: List<Track> = emptyList(),
    val albums: List<Album> = emptyList(),
    val artists: List<Artist> = emptyList(),
)

@Serializable
data class Health(
    val ok: Boolean = false,
    val id: String? = null,
    val name: String = "FluidMusic",
    val version: String = "",
    val onion_address: String? = null,
    val transcoding: Boolean = false,
)

@Serializable
data class Me(val id: Long, val name: String, val role: String)

@Serializable
data class ServerConn(val url: String, val token: String, val name: String? = null)

// ---------- profile data (same JSON as the desktop and web app) ----------

@Serializable
data class Settings(
    val theme: String = "fluid",
    val themeCustom: Map<String, String> = emptyMap(),
    val appear: String = "Dark",
    val streamQ: String = "Original",
    val volume: Double = 0.8,
    val normalize: Boolean = true,
    val visual: String = "Waves",
    val calm: Boolean = false,
    /** Suggest songs you don't have yet (sends only genre and artist names). */
    val discover: Boolean = true,
)

@Serializable
data class Playlist(val id: String, val name: String, val tracks: List<String> = emptyList())

@Serializable
data class Clock(
    val likes: Map<String, Double> = emptyMap(),
    val playlists: Map<String, Double> = emptyMap(),
    val settings: Double = 0.0,
)

@Serializable
data class SyncInfo(
    val id: String,
    val key: String,
    val epoch: Int,
    val device: String,
    val deviceKeys: String,
    val version: Long,
    val lastSynced: Double? = null,
    val lastError: String? = null,
)

@Serializable
data class BackupConf(
    val ns: String,
    val password: String? = null,
    val schedule: String = "Daily",
    val keep: Int = 7,
    val lastBackup: Double? = null,
    val lastError: String? = null,
)

@Serializable
data class ProfileData(
    val v: Int = 1,
    val settings: Settings = Settings(),
    val likes: List<String> = emptyList(),
    val playlists: List<Playlist> = emptyList(),
    /** Decoy mode only: album ids it shows, per server id. */
    val show: Map<String, List<Long>>? = null,
    val clock: Clock? = null,
    val profileT: Double? = null,
    val sync: SyncInfo? = null,
    val backups: BackupConf? = null,
    /** How often each song was played (track key → count). */
    val plays: Map<String, Int>? = null,
    /** Every request that left this device or your server for this profile. */
    val log: List<LogEntry>? = null,
)

/** The public part of a stored profile record (the rest is encrypted). */
@Serializable
data class ProfileRecord(
    val id: String,
    val name: String,
    val color: String,
    val photo: String? = null,
    val created_at: Long = 0,
    val lock: String? = null,
    val failures: Int = 0,
    val locked_until: Long = 0,
)

fun formatTime(seconds: Long): String {
    val s = seconds.coerceAtLeast(0)
    val h = s / 3600
    val m = (s % 3600) / 60
    val ss = (s % 60).toString().padStart(2, '0')
    return if (h > 0) "$h:${m.toString().padStart(2, '0')}:$ss" else "$m:$ss"
}

/** "FLAC 24/96", "MP3 320", like the mockup. */
fun formatFormat(t: Track): String {
    val lossless = t.codec in setOf("FLAC", "ALAC", "PCM")
    if (lossless && t.bit_depth != null && t.sample_rate != null) {
        val name = if (t.codec == "PCM") "WAV" else t.codec
        return "$name ${t.bit_depth}/${t.sample_rate / 1000}"
    }
    return if (t.bitrate != null) "${t.codec} ${t.bitrate}" else t.codec
}

fun greeting(hour: Int) = when {
    hour < 5 -> "Good evening"
    hour < 12 -> "Good morning"
    hour < 18 -> "Good afternoon"
    else -> "Good evening"
}
