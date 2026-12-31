package org.fluidmusic.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Lenient JSON shared by the app: unknown fields from newer servers are ignored. */
val json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = true
}

/** One of a song's artists. */
@Serializable
data class ArtistRef(val id: Long, val name: String)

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
    /** ReplayGain in hundredths of a dB, or null when the file has none. */
    val gain_track: Int? = null,
    val gain_album: Int? = null,
    /** The page the song came from (a YouTube video, a SoundCloud track…), or null for files that were added. */
    val source: String? = null,
    /** Set for songs suggested by discovery (not in your library). */
    val external: ExternalSong? = null,
    /** Set for a live radio station played through your server. */
    val radio: RadioRef? = null,
    /** Set for a podcast episode played through your server. */
    val podcast: EpisodeRef? = null,
    /** Everyone the song is by ([artist_id] is the first). Missing from older servers. */
    val artists: List<ArtistRef>? = null,
) {
    /** The artists whose pages this song is on. */
    val allArtists: List<ArtistRef>
        get() = artists?.takeIf { it.isNotEmpty() } ?: listOfNotNull(artist_id?.let { ArtistRef(it, artist ?: "Unknown artist") })

    /** The names of everyone the song is by (the album's artist when it has none). */
    val artistNames: List<String>
        get() = artists?.takeIf { it.isNotEmpty() }?.map { it.name } ?: listOfNotNull(artist ?: album_artist)

    fun isByArtist(id: Long) = allArtists.any { it.id == id }

    val displayTitle get() = title ?: "Unknown song"
    val displayArtist get() = artist ?: album_artist ?: "Unknown artist"

    /** Songs from your own library (not suggestions, radio or podcasts). */
    val isLibrary get() = external == null && radio == null && podcast == null
}

/** What the player needs to play a radio station. */
@Serializable
data class RadioRef(
    /** Server id for /api/radio/stream/{id} (expires after a day). */
    val id: String,
    val uuid: String,
    val image: String? = null,
    val homepage: String? = null,
    val country: String? = null,
    val codec: String? = null,
    val bitrate: Int? = null,
    val tags: List<String> = emptyList(),
)

/** What the player needs to play a podcast episode. */
@Serializable
data class EpisodeRef(
    /** Server id for /api/podcasts/stream/{id}. */
    val id: String,
    val feed: String,
    val guid: String,
    val show: String,
    val image: String? = null,
    val published: String? = null,
)

/** A stable negative id for things that aren't library songs (same hash as the web app). */
fun negId(key: String): Long {
    var h = 0
    for (c in key) h = h * 31 + c.code
    return -kotlin.math.abs((if (h == 0) 1 else h).toLong())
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

/** A song saved from a free music site into your music folder. */
@Serializable
data class SavedSong(val track: Track? = null, val path: String = "", val duplicate: Boolean = false)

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
data class RemotePlayer(
    val id: String,
    val name: String,
    val kind: String,
    val state: PlayerState = PlayerState(),
    val seen_secs_ago: Long = 0,
    /** Goes up each time the player reports; missing on older servers. */
    val rev: Long? = null,
)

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
    /** Made from a playlist, so its songs have covers of their own. Missing from older servers. */
    val song_covers: Boolean = false,
)

@Serializable
data class Artist(val id: Long, val name: String, val album_count: Int = 0, val track_count: Int = 0)

@Serializable
data class AlbumDetail(val album: Album, val tracks: List<Track>)

@Serializable
data class ArtistDetail(val artist: Artist, val albums: List<Album>, val tracks: List<Track>) {
    /** Songs with other artists too: deleting them takes them off those artists' pages as well. */
    val shared: List<Track> get() = tracks.filter { t -> t.allArtists.any { it.id != artist.id } }

    /** Songs by others on this artist's albums. They stay when the artist is deleted, and so does the artist. */
    val songsByOthers: Int
        get() {
            val mine = albums.map { it.id }.toSet()
            return maxOf(0, albums.sumOf { it.track_count } - tracks.count { it.album_id in mine })
        }
}

/** A song that couldn't be deleted with the others, and why. */
@Serializable
data class NotDeleted(val id: Long, val status: Int = 0, val error: String = "")

/** The answer to deleting many songs at once. */
@Serializable
data class DeletedSongs(val deleted: List<Long> = emptyList(), val failed: List<NotDeleted> = emptyList(), val undo: List<String> = emptyList())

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
data class ServerConn(
    val url: String,
    val token: String,
    val name: String? = null,
    /** This device's own library (started inside the app; its address changes each run). */
    val local: Boolean = false,
    /** Linked with this device's own key: [url] is on this device and leads to the server through the encrypted channel. */
    val linked: Boolean = false,
    /** What downloads and the kept library are filed under, when [url] changes each run. */
    val key: String? = null,
    /** For sync: another device on the network, reached through the encrypted channel (see Nearby.kt). */
    val nearby: Boolean = false,
    /** For sync: the library in this app, which other devices sync through. */
    val self: Boolean = false,
) {
    val filed: String get() = key ?: url
}

// ---------- profile data (same JSON as the desktop and web app) ----------

@Serializable
data class Settings(
    val theme: String = "fluid",
    val themeCustom: Map<String, String> = emptyMap(),
    val appear: String = "Dark",
    val streamQ: String = "Original",
    val volume: Double = 0.8,
    /** Even out volume: apply each song's ReplayGain (track gain, else album gain). */
    val normalize: Boolean = true,
    /** Start the next song the moment this one ends, with no silence between. */
    val gapless: Boolean = true,
    /** Seconds to blend one song into the next: 0 (off), 3, 6 or 12. */
    val crossfade: Int = 0,
    /** Playback speed for podcast episodes only: 1, 1.25, 1.5 or 2. */
    val podcastSpeed: Double = 1.0,
    /** Look for lyrics on LRCLIB (through your server) when a song has none. */
    val lyricsOnline: Boolean = true,
    /** Animated visual on Now playing: Auto (draws the instruments in each song), Waves, Bars, Pulse, Orbit or Off. A song can choose its own. */
    val visual: String = "Auto",
    /** The visual was picked in Settings (before Auto, everyone had Waves without picking it). */
    val visualPicked: Boolean = false,
    /** How strongly the visual follows the music: Steady, A little, A lot or Max. */
    val visualReact: String = DEFAULT_REACT,
    val calm: Boolean = false,
    /** Suggest songs you don't have yet (sends only genre and artist names). */
    val discover: Boolean = true,
    /** Settings › Sources, by service id (see Services.kt). Missing ones use the defaults. */
    val services: Map<String, ServicePrefs> = emptyMap(),
    /** Artists whose new songs Home shows, and how often to look for them (see Following.kt). */
    val follow: FollowPrefs = FollowPrefs(),
    /** When the queue runs out, keep playing similar songs. */
    val autoplay: Boolean = true,
    /** Deleting a song keeps it from coming back, unless you say otherwise that time. */
    val blockDeleted: Boolean = false,
    /** When the queue runs out, also download a song by the same or a similar artist and play it next. */
    val nextDownload: Boolean = true,
    /** When the queue runs out and nothing else is left, start it over. */
    val nextLoop: Boolean = true,
    /** Back starts the song over when it's more than 3 s in, instead of going to the previous one. */
    val backRestarts: Boolean = false,
    /** The text about risks shown before the first import, once accepted (see Bring.kt). */
    val importAccepted: RisksAccepted? = null,
) {
    /** The visual setting in effect: Waves that was never picked becomes Auto. */
    val visualSetting: String get() = if (!visualPicked && visual == "Waves") "Auto" else visual
}

@Serializable
data class Playlist(
    val id: String,
    val name: String,
    val tracks: List<String> = emptyList(),
    /** The online playlist it was downloaded from (see PlaylistDownload.kt). */
    val online: OnlineList? = null,
)

@Serializable
data class Clock(
    val likes: Map<String, Double> = emptyMap(),
    val playlists: Map<String, Double> = emptyMap(),
    val settings: Double = 0.0,
    /** Favourite stations by uuid. Missing in data from older versions. */
    val stations: Map<String, Double>? = null,
    /** Followed podcasts by feed URL. Missing in data from older versions. */
    val podcasts: Map<String, Double>? = null,
)

/**
 * A favourite radio station, keyed by Radio Browser's `uuid` (the server's
 * stream ids expire, so it's played again via /api/radio/station/{uuid}).
 */
@Serializable
data class SavedStation(
    val uuid: String,
    val name: String,
    val tags: List<String> = emptyList(),
    val country: String? = null,
    val codec: String? = null,
    val bitrate: Int? = null,
    val homepage: String? = null,
    /** When it was added, in milliseconds since 1970. */
    val added_at: Long = 0,
)

/** A podcast you follow, keyed by its RSS feed URL. */
@Serializable
data class PodcastSub(val feed: String, val title: String, val author: String? = null, val added_at: Long = 0)

/** How far you got in one episode. */
@Serializable
data class EpisodeProgress(
    /** Position in seconds. */
    val pos_s: Double = 0.0,
    /** Played to the end, or marked as played. */
    val done: Boolean = false,
    /** When this changed, in milliseconds since 1970. The newest wins when merging. */
    val at: Double = 0.0,
)

/** Key for an episode in `episodes`: the feed URL, a "|", then the episode's guid. */
fun episodeKey(feed: String, guid: String) = "$feed|$guid"

// ---------- radio, podcasts and lyrics from the server ----------

@Serializable
data class Station(
    val id: String,
    val uuid: String,
    val name: String,
    val tags: List<String> = emptyList(),
    val country: String? = null,
    val codec: String? = null,
    val bitrate: Int? = null,
    val homepage: String? = null,
    val image: String? = null,
)

@Serializable
data class StationList(val stations: List<Station> = emptyList(), val lookups: List<Lookup> = emptyList())

@Serializable
data class StationOne(val station: Station, val lookups: List<Lookup> = emptyList())

@Serializable
data class PodcastHit(val title: String, val author: String? = null, val feed: String, val image: String? = null)

@Serializable
data class PodcastHits(val podcasts: List<PodcastHit> = emptyList(), val lookups: List<Lookup> = emptyList())

@Serializable
data class Episode(
    val guid: String,
    val id: String,
    val title: String,
    val published: String? = null,
    val duration_s: Long? = null,
    val description: String? = null,
    val mime: String? = null,
)

@Serializable
data class Feed(
    val title: String,
    val author: String? = null,
    val description: String? = null,
    val image: String? = null,
    val link: String? = null,
    val episodes: List<Episode> = emptyList(),
)

@Serializable
data class FeedResult(val feed: Feed, val lookups: List<Lookup> = emptyList())

@Serializable
data class Lyrics(val synced: String? = null, val plain: String? = null, val source: String = "file")

@Serializable
data class LyricsResult(val lyrics: Lyrics? = null, val lookups: List<Lookup> = emptyList())

/** Lyrics found online for a song, to choose from. */
@Serializable
data class FoundLyrics(
    /** "LRCLIB", a plugin's name, "YouTube description", "YouTube captions"… */
    val source: String,
    /** What was found there, like "Artist – Title · Album · 3:45". */
    val detail: String = "",
    val synced: String? = null,
    val plain: String? = null,
) {
    val text get() = synced ?: plain.orEmpty()
}

@Serializable
data class FindLyricsResult(
    val found: List<FoundLyrics> = emptyList(),
    val lookups: List<Lookup> = emptyList(),
    /** The speech-to-text program on the library's computer, or null. */
    val transcriber: String? = null,
    /** Lyrics with no times can be timed to the song (YouTube's captions or Whisper). */
    val can_time: Boolean = false,
)

@Serializable
data class LyricsSaved(val lyrics: Lyrics? = null, val saved_in: String = "file")

/** Listening to a song for its lyrics, on the computer the library runs on. */
@Serializable
data class TranscribeJob(
    /** idle, running, done or failed. */
    val state: String = "idle",
    val step: String? = null,
    val lyrics: Lyrics? = null,
    val error: String? = null,
    val transcriber: String? = null,
    /** "listen" (writing lyrics down) or "time" (timing lyrics). */
    val kind: String? = null,
    /** Saved into the song already (timing, when asked). */
    val saved: Boolean = false,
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
    /** Favourite radio stations, newest first. */
    val stations: List<SavedStation>? = null,
    /** Podcasts you follow, newest first. */
    val podcasts: List<PodcastSub>? = null,
    /** Episode progress by [episodeKey]. */
    val episodes: Map<String, EpisodeProgress>? = null,
    /** Decoy mode only: album ids it shows, per server id. */
    val show: Map<String, List<Long>>? = null,
    val clock: Clock? = null,
    val profileT: Double? = null,
    val sync: SyncInfo? = null,
    val backups: BackupConf? = null,
    /** How often each song was played (track key → count). */
    val plays: Map<String, Int>? = null,
    /** What a file is when it isn't a song (podcast, audiobook, memo, sound), by track key. Those stay out of your music. */
    val kinds: Map<String, String>? = null,
    /** Every request that left this device or your server for this profile. */
    val log: List<LogEntry>? = null,
    /** Plays that counted, newest first (at most [HISTORY_MAX]). Never in decoy mode. */
    val history: List<HistoryEntry>? = null,
    /** "Delete history everywhere": plays at or before this time (ms) are dropped on every device. */
    val history_cleared_at: Long? = null,
    /** This device only: what you searched for, newest first (see SearchHistory.kt). Never in decoy mode. */
    val searches: List<SearchEntry>? = null,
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

/** "What is this?": a file can be a song or something else; only songs are music. */
val FILE_KINDS = listOf("song" to "Song", "podcast" to "Podcast episode", "audiobook" to "Audiobook", "memo" to "Voice memo", "sound" to "Sound or other")

private val SITES = listOf(
    "youtube.com" to "YouTube", "youtu.be" to "YouTube", "soundcloud.com" to "SoundCloud", "snd.sc" to "SoundCloud",
    "bandcamp.com" to "Bandcamp", "vimeo.com" to "Vimeo", "mixcloud.com" to "Mixcloud", "audiomack.com" to "Audiomack",
    "archive.org" to "Internet Archive", "jamendo.com" to "Jamendo", "freemusicarchive.org" to "Free Music Archive",
    "nicovideo.jp" to "Niconico", "bilibili.com" to "Bilibili", "tiktok.com" to "TikTok", "twitch.tv" to "Twitch",
)

/** The site a song's source link is on ("YouTube", "SoundCloud"…, or its host name), as the server names it. */
fun sourceName(url: String): String {
    val host = runCatching { java.net.URI(url.trim()).host }.getOrNull()?.lowercase()?.removePrefix("www.")?.removePrefix("m.")
        ?: return ""
    if (host.startsWith("music.youtube.")) return "YouTube Music"
    return SITES.firstOrNull { (d, _) -> host == d || host.endsWith(".$d") }?.second ?: host
}
