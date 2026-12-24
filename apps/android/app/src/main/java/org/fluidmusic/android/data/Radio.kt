package org.fluidmusic.android.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.fluidmusic.android.R
import org.fluidmusic.android.playback.Playback

// Internet radio and podcasts through your server (same rules as the web
// app's radio.ts, podcasts.ts and lyrics.ts). Every lookup goes into the
// Privacy log; nothing is looked up in decoy mode.

/** Genre chips: label → Radio Browser tag. */
val GENRES = listOf(
    "Jazz" to "jazz", "Rock" to "rock", "Classical" to "classical", "News" to "news", "Lo-fi" to "lofi", "Pop" to "pop",
    "Electronic" to "electronic", "Ambient" to "ambient", "Hip hop" to "hiphop", "Folk" to "folk", "Talk" to "talk",
)

fun toSaved(s: Station, now: Long) = SavedStation(s.uuid, s.name, s.tags, s.country, s.codec, s.bitrate, s.homepage, now)

class Radio(private val s: AppState, private val d: Discovery) {
    /** Radio may look things up: on in Settings › Sources, connected, a profile is open, and this isn't decoy mode. */
    val allowed: Boolean get() = !s.inDecoy && s.api != null && s.active != null && s.settings.usable(ServiceIds.RADIO)

    /** Stations in Search. */
    val searchAllowed: Boolean get() = allowed && s.settings.inSearch(ServiceIds.RADIO)

    /** Stations on Home. */
    val homeAllowed: Boolean get() = allowed && s.settings.onHome(ServiceIds.RADIO)

    /** Your favourite stations (synced), newest first. */
    val favourites: List<SavedStation> get() = if (s.inDecoy) emptyList() else s.viewData.stations ?: emptyList()

    fun isFavourite(uuid: String) = favourites.any { it.uuid == uuid }

    /** Images for stations, from the last time they were looked up. */
    val images = mutableStateMapOf<String, String?>()
    private val fresh = HashMap<String, Pair<Station, Long>>()
    private val cache = HashMap<String, Pair<Long, List<Station>>>()

    fun toggleFavourite(st: SavedStation) {
        if (s.inDecoy) return
        val on = isFavourite(st.uuid)
        s.update { x ->
            val list = x.stations ?: emptyList()
            x.copy(stations = if (on) list.filter { it.uuid != st.uuid } else listOf(st.copy(added_at = System.currentTimeMillis())) + list)
        }
        s.showToast(s.str(if (on) R.string.radio_fav_removed else R.string.radio_fav_added, st.name))
    }

    private fun remember(list: List<Station>) {
        val now = System.currentTimeMillis()
        for (x in list) {
            fresh[x.uuid] = x to now
            images[x.uuid] = x.image
        }
    }

    /** Searches stations by text or genre (neither: popular stations). Cached for 10 minutes. */
    suspend fun search(q: String?, tag: String?): List<Station> {
        val a = s.api ?: return emptyList()
        if (!allowed) return emptyList()
        val key = "${q?.trim()?.lowercase() ?: ""}|${tag ?: ""}"
        cache[key]?.let { (at, list) -> if (System.currentTimeMillis() - at < 600_000) return list }
        val r = a.radioSearch(q?.trim()?.ifEmpty { null }, tag)
        d.log(r.lookups)
        remember(r.stations)
        cache[key] = System.currentTimeMillis() to r.stations
        return r.stations
    }

    /** Looks up saved stations whose picture isn't known yet, once each. */
    suspend fun loadImages(list: List<SavedStation>) {
        val a = s.api ?: return
        if (!allowed) return
        for (x in list) {
            if (x.uuid in images) continue
            images[x.uuid] = null
            try {
                val r = a.radioStation(x.uuid)
                d.log(r.lookups)
                remember(listOf(r.station))
            } catch (e: kotlinx.coroutines.CancellationException) {
                images.remove(x.uuid)
                throw e
            } catch (_: Exception) {
                // It keeps its letter.
            }
        }
    }

    fun track(st: Station) = Track(
        id = negId("radio:${st.uuid}"), title = st.name, artist = st.country ?: s.str(R.string.radio_live_radio),
        genre = st.tags.take(2).joinToString(", ").ifEmpty { null }, codec = st.codec ?: "Stream", bitrate = st.bitrate,
        radio = RadioRef(st.id, st.uuid, st.image, st.homepage, st.country, st.codec, st.bitrate, st.tags),
    )

    /** Plays a station live. Saved stations are looked up again by uuid first (the server's ids expire). */
    suspend fun play(uuid: String, name: String) {
        val a = s.api ?: return
        if (!allowed) return
        var st = fresh[uuid]
        if (st == null || System.currentTimeMillis() - st.second > 6 * 3600_000L) {
            try {
                val r = a.radioStation(uuid)
                d.log(r.lookups)
                remember(listOf(r.station))
                st = fresh[uuid]
            } catch (e: Exception) {
                s.showToast(s.str(R.string.radio_cant_play, name))
                return
            }
        }
        st?.let { Playback.playTracks(listOf(track(it.first))) }
    }
}

sealed interface FeedState {
    data object Loading : FeedState
    data class Ok(val feed: Feed, val at: Long) : FeedState
    data class Failed(val error: String, val at: Long) : FeedState
}

class Podcasts(private val s: AppState, private val d: Discovery) {
    val allowed: Boolean get() = !s.inDecoy && s.api != null && s.active != null && s.settings.usable(ServiceIds.PODCASTS)

    /** Shows you follow (synced), newest first. */
    val subscriptions: List<PodcastSub> get() = if (s.inDecoy) emptyList() else s.viewData.podcasts ?: emptyList()

    fun isFollowing(feed: String) = subscriptions.any { it.feed == feed }

    /** Feeds fetched this session, by URL. */
    val feeds = mutableStateMapOf<String, FeedState>()

    fun feedOf(url: String) = (feeds[url] as? FeedState.Ok)?.feed

    /** Fetches a show's feed (cached for 30 minutes unless forced). */
    suspend fun loadFeed(url: String, force: Boolean = false): Feed? {
        val a = s.api ?: return null
        if (!allowed) return null
        when (val cur = feeds[url]) {
            FeedState.Loading -> return null
            is FeedState.Ok -> if (!force && System.currentTimeMillis() - cur.at < 30 * 60_000L) return cur.feed
            else -> {}
        }
        feeds[url] = FeedState.Loading
        return try {
            val r = a.podcastFeed(url)
            d.log(r.lookups)
            feeds[url] = FeedState.Ok(r.feed, System.currentTimeMillis())
            r.feed
        } catch (e: Exception) {
            feeds[url] = FeedState.Failed(e.message?.takeIf { it.isNotBlank() } ?: s.str(R.string.podcasts_bad_feed), System.currentTimeMillis())
            null
        }
    }

    suspend fun search(q: String): List<PodcastHit> {
        val a = s.api ?: return emptyList()
        if (!allowed || q.isBlank()) return emptyList()
        val r = a.podcastSearch(q.trim())
        d.log(r.lookups)
        return r.podcasts
    }

    /** Top free shows, overall (no genre) or in one category. Falls back to a search on older servers. */
    suspend fun top(genre: Int?): List<PodcastHit> {
        val a = s.api ?: return emptyList()
        if (!allowed) return emptyList()
        return try {
            val r = a.podcastTop(genre)
            d.log(r.lookups)
            r.podcasts
        } catch (e: ApiException) {
            if (e.status != 404) throw e
            search(PODCAST_GENRES.firstOrNull { it.first == genre }?.second ?: "podcast")
        }
    }

    /** Follows a show. Without a title (a pasted link), the feed is read first to check it. */
    suspend fun follow(feedUrl: String, title: String? = null, author: String? = null): Boolean {
        if (s.inDecoy) return false
        val url = feedUrl.trim()
        var t = title
        var au = author
        if (t == null) {
            val f = loadFeed(url)
            if (f == null) {
                val st = feeds[url]
                s.showToast(if (st is FeedState.Failed) s.str(R.string.podcasts_feed_error, st.error) else s.str(R.string.podcasts_bad_feed))
                return false
            }
            t = f.title
            au = f.author
        }
        if (!isFollowing(url)) {
            val sub = PodcastSub(url, t, au, System.currentTimeMillis())
            s.update { x -> x.copy(podcasts = listOf(sub) + (x.podcasts ?: emptyList()).filter { it.feed != url }) }
        }
        s.showToast(s.str(R.string.podcasts_followed, t))
        return true
    }

    fun unfollow(feedUrl: String) {
        val p = subscriptions.firstOrNull { it.feed == feedUrl }
        s.update { x -> x.copy(podcasts = (x.podcasts ?: emptyList()).filter { it.feed != feedUrl }) }
        if (p != null) s.showToast(s.str(R.string.podcasts_unfollowed, p.title))
    }

    fun progressOf(feedUrl: String, guid: String): EpisodeProgress? = s.viewData.episodes?.get(episodeKey(feedUrl, guid))

    fun track(feedUrl: String, f: Feed, e: Episode) = Track(
        id = negId("podcast:$feedUrl|${e.guid}"), title = e.title, artist = f.title, album = f.author, album_artist = f.author,
        duration_ms = (e.duration_s ?: 0) * 1000, codec = e.mime?.split('/')?.getOrNull(1)?.uppercase() ?: "Audio",
        podcast = EpisodeRef(e.id, feedUrl, e.guid, f.title, f.image, e.published),
    )

    fun play(feedUrl: String, f: Feed, e: Episode) = Playback.playTracks(listOf(track(feedUrl, f, e)))

    /** Marks an episode played or not played. */
    fun mark(feedUrl: String, guid: String, done: Boolean) {
        val k = episodeKey(feedUrl, guid)
        s.update { x ->
            val prev = x.episodes?.get(k)
            x.copy(episodes = (x.episodes ?: emptyMap()) + (k to EpisodeProgress(if (done) prev?.pos_s ?: 0.0 else 0.0, done, s.now())))
        }
    }

    data class Latest(val feedUrl: String, val feed: Feed, val ep: Episode)

    /** Latest episodes across the shows you follow (from feeds loaded so far). */
    fun latest(): List<Latest> = subscriptions.flatMap { sub ->
        val f = feedOf(sub.feed) ?: return@flatMap emptyList()
        f.episodes.take(5).map { Latest(sub.feed, f, it) }
    }.sortedByDescending { publishedMs(it.ep.published) ?: 0L }.take(12)
}

/** Reads a feed's date (RFC 2822 usually, sometimes ISO 8601), or null. */
fun publishedMs(p: String?): Long? {
    if (p.isNullOrBlank()) return null
    p.trim().toLongOrNull()?.let { return it * 1000 }
    runCatching { return java.time.ZonedDateTime.parse(p.trim(), java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toEpochMilli() }
    runCatching { return java.time.OffsetDateTime.parse(p.trim()).toInstant().toEpochMilli() }
    runCatching { return java.time.Instant.parse(p.trim()).toEpochMilli() }
    return null
}

/** Looks like a feed link someone pasted. */
fun looksLikeUrl(v: String) = Regex("""^https?://\S+\.\S+""", RegexOption.IGNORE_CASE).containsMatchIn(v.trim())

sealed interface LyricsState {
    data object Loading : LyricsState
    data class None(val online: Boolean) : LyricsState
    data object Error : LyricsState
    data class Ok(val lyrics: Lyrics, val synced: List<LrcLine>?, val plain: List<String>?) : LyricsState
}

/** Lyrics for library songs: from the file, or from LRCLIB through your server when allowed (never in decoy mode). */
class LyricsStore(private val s: AppState, private val d: Discovery) {
    /** Online lookups are allowed right now. */
    val online: Boolean get() = s.settings.lyricsOnline && !s.inDecoy

    private val cache = mutableStateMapOf<String, LyricsState>()
    private fun key(t: Track, online: Boolean) = "${s.api?.conn?.url ?: ""}|${t.id}|${if (online) 1 else 0}"

    fun state(t: Track?): LyricsState? = if (t == null || !t.isLibrary) null else cache[key(t, online)]

    suspend fun load(t: Track) {
        val a = s.api ?: return
        if (!t.isLibrary) return
        val on = online
        val k = key(t, on)
        if (cache[k] != null && cache[k] != LyricsState.Error) return
        cache[k] = LyricsState.Loading
        cache[k] = try {
            val r = a.lyrics(t.id, on)
            d.log(r.lookups)
            var l = r.lyrics
            // Nothing in the file or on LRCLIB: ask the lyrics plugins.
            if (l == null && on && !t.title.isNullOrBlank() && !t.artist.isNullOrBlank()) {
                runCatching { a.pluginLyrics(t.title!!, t.artist!!) }.getOrNull()?.let { p ->
                    d.log(p.lookups)
                    if (!p.lyrics.isNullOrBlank()) l = Lyrics(plain = p.lyrics, source = p.source ?: "a plugin")
                }
            }
            val synced = l?.synced?.let(::parseLrc)
            val plain = l?.plain?.let(::plainLines)
            if (l != null && (!synced.isNullOrEmpty() || plain?.any { it.isNotEmpty() } == true)) {
                LyricsState.Ok(l, synced?.takeIf { it.isNotEmpty() }, plain)
            } else LyricsState.None(on)
        } catch (e: Exception) {
            LyricsState.Error
        }
    }

    /** Forgets the lyrics loaded for a track (after they're saved), and loads them again. */
    suspend fun reload(t: Track) {
        val prefix = "${s.api?.conn?.url ?: ""}|${t.id}|"
        cache.keys.filter { it.startsWith(prefix) }.forEach { cache.remove(it) }
        load(t)
    }

    /** Songs whose lyrics are being timed, by id, with what it's doing. */
    val timing = mutableStateMapOf<Long, String>()

    /**
     * Times lyrics to the song on the library's computer (YouTube's captions
     * or Whisper) and waits for it. With [save], the server saves them and
     * they're loaded again here. Returns the timed text; throws with why not.
     */
    suspend fun timeToSong(t: Track, text: String, save: Boolean): String {
        val a = s.api ?: throw IllegalStateException("Not connected")
        try {
            var j = a.timeLyrics(t.id, text, save, online)
            while (j.state == "running") {
                timing[t.id] = j.step ?: "Working"
                kotlinx.coroutines.delay(2000)
                j = a.transcribeStatus(t.id)
            }
            if (j.state == "failed") throw IllegalStateException(j.error ?: "Timing stopped")
            if (j.state != "done") throw IllegalStateException("Timing stopped")
            if (j.saved) reload(t)
            return j.lyrics?.let { it.synced ?: it.plain }.orEmpty()
        } finally {
            timing.remove(t.id)
        }
    }

    var open by mutableStateOf(false)
}

/** Browse categories: Apple's podcast genre ids, the same list as the server's. */
val PODCAST_GENRES = listOf(
    1303 to "Comedy",
    1489 to "News",
    1488 to "True crime",
    1324 to "Society and culture",
    1318 to "Technology",
    1533 to "Science",
    1487 to "History",
    1310 to "Music",
    1545 to "Sports",
    1321 to "Business",
    1512 to "Health and fitness",
    1304 to "Education",
    1301 to "Arts",
    1309 to "TV and film",
    1483 to "Fiction",
    1305 to "Kids and family",
    1502 to "Leisure",
    1314 to "Religion and spirituality",
)
