package org.fluidmusic.android.data

import kotlinx.serialization.Serializable

// YouTube, Spotify and SoundCloud search through your library (server
// external.rs). Only the words typed are sent; Spotify and SoundCloud use
// the client ID and secret from Settings › Services.

@Serializable
data class ExternalKey(val client_id: String, val client_secret: String)

@Serializable
data class ExternalRequest(
    val q: String,
    val youtube: Boolean = false,
    val spotify: ExternalKey? = null,
    val soundcloud: ExternalKey? = null,
)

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
)

@Serializable
data class ExternalSource(val service: String, val found: Int = 0, val error: String? = null)

@Serializable
data class ExternalResult(
    val results: List<ExternalHit> = emptyList(),
    val sources: List<ExternalSource> = emptyList(),
    val lookups: List<Lookup> = emptyList(),
)

val EXTERNAL_NAMES = mapOf(ServiceIds.YOUTUBE to "YouTube", ServiceIds.SPOTIFY to "Spotify", ServiceIds.SOUNDCLOUD to "SoundCloud")

/** What to ask for with these settings, or null when none of the three is usable. */
fun Settings.externalRequest(q: String): ExternalRequest? {
    fun key(id: String) = if (inSearch(id)) prefs(id).let { ExternalKey(it.clientId.trim(), it.clientSecret.trim()) } else null
    val r = ExternalRequest(q.trim(), inSearch(ServiceIds.YOUTUBE), key(ServiceIds.SPOTIFY), key(ServiceIds.SOUNDCLOUD))
    return r.takeIf { it.q.length >= 2 && (it.youtube || it.spotify != null || it.soundcloud != null) }
}

/** "Search" words that find a copy of this in your library or free music. */
fun ExternalHit.copyQuery(): String = listOfNotNull(artist?.substringBefore(","), title.substringBefore(" (").substringBefore(" [")).joinToString(" ").trim()
