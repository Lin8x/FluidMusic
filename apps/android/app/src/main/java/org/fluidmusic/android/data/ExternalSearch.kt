package org.fluidmusic.android.data

import kotlinx.serialization.Serializable

// YouTube, Spotify and SoundCloud search through your library (server
// external.rs). Only the words typed are sent; Spotify and SoundCloud use
// the client ID and secret from Settings › Sources.

@Serializable
data class ExternalKey(val client_id: String, val client_secret: String)

@Serializable
data class ExternalRequest(
    val q: String,
    val youtube: Boolean = false,
    val spotify: ExternalKey? = null,
    val soundcloud: ExternalKey? = null,
    /** Results per service (the server's default is 12, at most 40). */
    val limit: Int? = null,
    /** Artists you play most or follow, and artists that sound like them: your server ranks their songs a little higher and sends them nowhere. */
    val taste: List<String> = emptyList(),
    val alike: List<String> = emptyList(),
    /** Look for playlists too (an older server finds none). */
    val playlists: Boolean = false,
)

@Serializable
data class SimilarRequest(val artists: List<String>, val skip: List<String> = emptyList())

@Serializable
data class SimilarArtist(val name: String, val like: String = "")

@Serializable
data class SimilarResult(val artists: List<SimilarArtist> = emptyList(), val lookups: List<Lookup> = emptyList())

/** Results Search asks each service for: enough to show more than the first few. */
const val SEARCH_LIMIT = 30

@Serializable
data class ExternalHit(
    val service: String,
    val id: String,
    val title: String,
    val artist: String? = null,
    val duration_ms: Long? = null,
    val image: String? = null,
    val url: String,
    val embed: String? = null,
    /** How good a result it is, in percent; under 60 is a loose match (none from an older server). */
    val score: Int? = null,
)

/** A playlist found on a service. */
@Serializable
data class ExternalPlaylist(
    val service: String,
    val id: String,
    val title: String,
    /** Who made it. */
    val owner: String? = null,
    /** How many songs, when the service says. */
    val count: Int? = null,
    val image: String? = null,
    val url: String,
    /** The service's player for the whole playlist. */
    val embed: String? = null,
)

/** Which playlist's songs to read; Spotify and SoundCloud need your key. */
@Serializable
data class PlaylistRequest(val service: String, val id: String, val key: ExternalKey? = null)

fun Settings.playlistRequest(p: ExternalPlaylist): PlaylistRequest {
    val x = prefs(p.service)
    val key = ExternalKey(x.clientId.trim(), x.clientSecret.trim()).takeIf { it.client_id.isNotEmpty() && it.client_secret.isNotEmpty() }
    return PlaylistRequest(p.service, p.id, key)
}

/** What's in a playlist found online. */
@Serializable
data class OnlinePlaylist(
    val title: String? = null,
    val owner: String? = null,
    /** How many songs the service says it has. */
    val count: Int? = null,
    val songs: List<ExternalHit> = emptyList(),
    /** It has more songs than were read. */
    val more: Boolean = false,
    val lookups: List<Lookup> = emptyList(),
)

/** A song found online, as the song Song info shows. Only for showing: nothing plays it. */
fun ExternalHit.infoTrack(): Track = Suggestion(
    id = "info-$service-$id", title = title, artist = artist ?: "", source = EXTERNAL_NAMES[service] ?: service,
    license = "", duration_ms = duration_ms ?: 0, page = url,
).toTrack().copy(artist = artist, codec = "")

@Serializable
data class AboutRequest(val url: String)

/** What YouTube or SoundCloud says about a song's page, for Song info (server source.rs). */
@Serializable
data class OnlineAbout(
    /** The page's whole title. */
    val title: String? = null,
    /** The song's own name, when the site has it apart from the title. */
    val track: String? = null,
    val artist: String? = null,
    /** Who put it up. */
    val channel: String? = null,
    val album: String? = null,
    val genre: String? = null,
    /** YYYY-MM-DD, or just the year. */
    val released: String? = null,
    val uploaded: String? = null,
    val plays: Long? = null,
    val duration_ms: Long? = null,
    val description: String? = null,
)

@Serializable
data class AboutResult(val about: OnlineAbout = OnlineAbout(), val lookups: List<Lookup> = emptyList())

/** Whether the server can say more about this page (YouTube and SoundCloud). */
fun hasAbout(page: String?): Boolean = page != null && sourceName(page) in setOf("YouTube", "YouTube Music", "SoundCloud")

/** One song from a new release (server external.rs). */
@Serializable
data class NewSong(
    /** The artist it was looked up for. */
    val artist: String,
    val title: String,
    /** The single, EP or album it's on. */
    val release: String = "",
    /** single, ep or album. */
    val kind: String = "single",
    /** The day it came out, as YYYY-MM-DD. */
    val date: String,
    val duration_ms: Long? = null,
    val image: String? = null,
    /** The release's page on Deezer. */
    val url: String,
)

@Serializable
data class NewSongsRequest(val artists: List<String>, val days: Int)

@Serializable
data class NewSongs(
    val songs: List<NewSong> = emptyList(),
    /** Artists Deezer doesn't know. */
    val unknown: List<String> = emptyList(),
    /** Artists whose lookup failed. */
    val failed: List<String> = emptyList(),
    /** Image ids of the artists' photos, by the name asked about. */
    val pictures: Map<String, String> = emptyMap(),
    val lookups: List<Lookup> = emptyList(),
)

@Serializable
data class ArtistRequest(val name: String)

/** One album, EP or single by an artist who may not be in your library. */
@Serializable
data class ArtistAlbum(
    val title: String,
    /** single, ep or album. */
    val kind: String = "album",
    /** The day it came out, as YYYY-MM-DD. */
    val date: String = "",
    val image: String? = null,
    val url: String = "",
)

/** An artist's photo and releases; empty when Deezer doesn't know them. */
@Serializable
data class ArtistProfile(val picture: String? = null, val albums: List<ArtistAlbum> = emptyList(), val lookups: List<Lookup> = emptyList())

/** A YouTube video your server streams to the app (server watch.rs). */
@Serializable
data class WatchStream(
    val id: String,
    /** False when YouTube only offered sound. */
    val video: Boolean = true,
    val mime: String = "video/mp4",
    val title: String? = null,
    val duration_ms: Long? = null,
)

@Serializable
data class ExternalSource(val service: String, val found: Int = 0, val error: String? = null)

@Serializable
data class ExternalResult(
    val results: List<ExternalHit> = emptyList(),
    /** Only when asked for. */
    val playlists: List<ExternalPlaylist> = emptyList(),
    val sources: List<ExternalSource> = emptyList(),
    val lookups: List<Lookup> = emptyList(),
    /** What YouTube thinks was meant, when the search looks misspelled. */
    val corrected: String? = null,
)

val EXTERNAL_NAMES = mapOf(ServiceIds.YOUTUBE to "YouTube", ServiceIds.SPOTIFY to "Spotify", ServiceIds.SOUNDCLOUD to "SoundCloud")

/** What to ask for with these settings, or null when none of the three is usable. [only] limits it to these services. */
fun Settings.externalRequest(q: String, limit: Int = SEARCH_LIMIT, only: Set<String>? = null): ExternalRequest? {
    fun use(id: String) = inSearch(id) && (only == null || id in only)
    fun key(id: String) = if (use(id)) prefs(id).let { ExternalKey(it.clientId.trim(), it.clientSecret.trim()) } else null
    val r = ExternalRequest(q.trim(), use(ServiceIds.YOUTUBE), key(ServiceIds.SPOTIFY), key(ServiceIds.SOUNDCLOUD), limit)
    return r.takeIf { it.q.length >= 2 && (it.youtube || it.spotify != null || it.soundcloud != null) }
}

/** "Search" words that find a copy of this in your library or free music. */
fun ExternalHit.copyQuery(): String = listOfNotNull(artist?.substringBefore(","), title.substringBefore(" (").substringBefore(" [")).joinToString(" ").trim()
