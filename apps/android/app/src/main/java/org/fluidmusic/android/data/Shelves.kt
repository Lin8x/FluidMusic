package org.fluidmusic.android.data

// What Home and Your Library show (the same rules as the web app's
// shelves.ts). Home grows with the library: nothing, one song, a few songs or
// a big collection each get their own layout. Phones keep play counts rather
// than a play history, so "played" here is how often something was played.

enum class LibSize { Empty, One, Few, Many }

/** Up to this many songs, Home lists every song instead of shelves. */
const val FEW_SONGS = 12

fun libSize(songs: Int): LibSize = when {
    songs <= 0 -> LibSize.Empty
    songs == 1 -> LibSize.One
    songs < FEW_SONGS -> LibSize.Few
    else -> LibSize.Many
}

enum class ItemKind { Liked, Playlist, Album, Artist, Song }

/** One thing in Your Library or a Home tile. */
data class LibItem(
    val kind: ItemKind,
    /** Unique across kinds, e.g. `album:12`. */
    val key: String,
    /** Album, artist or song id (as text), or the playlist id. */
    val id: String,
    val title: String,
    val sub: String,
    val creator: String,
    val coverTrack: Long?,
    /** Larger is newer: the newest song id in it (ids grow as songs are added). */
    val added: Long,
    /** How often songs in it were played. */
    val played: Int,
    val count: Int,
    /** Who a song or album is by, to open their pages from the line under the title. */
    val by: List<NamePart> = emptyList(),
)

private fun songs(n: Int) = "$n ${if (n == 1) "song" else "songs"}"

fun libraryItems(
    albums: List<Album>,
    artists: List<Artist>,
    tracks: List<Track>,
    playlists: List<Playlist>,
    liked: List<Track>,
    resolve: (List<String>) -> List<Track>,
    plays: (Track) -> Int,
    showLiked: Boolean = true,
): List<LibItem> {
    val out = mutableListOf<LibItem>()
    val sum = { ts: List<Track> -> ts.sumOf(plays) }
    if (showLiked || liked.isNotEmpty()) {
        out += LibItem(ItemKind.Liked, "liked", "liked", "Liked songs", "Playlist · ${songs(liked.size)}", "", null, Long.MAX_VALUE, sum(liked), liked.size)
    }
    playlists.forEachIndexed { n, p ->
        val ts = resolve(p.tracks)
        // Songs that play from YouTube count too; one from Spotify or SoundCloud plays in their own player.
        val count = ts.size + (p.online?.songs?.count { it.key == null && !it.missing } ?: 0)
        val note = playerOf(p)?.let { EXTERNAL_NAMES[it.service] } ?: songs(count)
        out += LibItem(ItemKind.Playlist, "playlist:${p.id}", p.id, p.name, "Playlist · $note", "", ts.firstOrNull()?.id, 1_000_000_000_000L + n, sum(ts), count)
    }
    // An album shows once you have at least two of its songs; one song of an album is listed as that song.
    val byAlbum = tracks.filter { it.album_id != null }.groupBy { it.album_id!! }
    fun isAlbum(id: Long?) = id != null && (byAlbum[id]?.size ?: 0) >= 2
    for (a in albums) {
        if (!isAlbum(a.id)) continue
        val ts = byAlbum[a.id].orEmpty()
        out += LibItem(
            ItemKind.Album, "album:${a.id}", a.id.toString(), a.title, "Album · ${a.album_artist ?: "Unknown artist"}", a.album_artist ?: "",
            a.cover_track_id, ts.maxOfOrNull { it.id } ?: a.cover_track_id ?: 0, sum(ts), a.track_count, a.nameParts(),
        )
    }
    val byArtist = tracks.flatMap { t -> t.allArtists.map { it.id to t } }.groupBy({ it.first }, { it.second })
    for (a in artists) {
        val ts = byArtist[a.id].orEmpty()
        val cover = albums.firstOrNull { it.album_artist_id == a.id && it.cover_track_id != null }?.cover_track_id ?: ts.firstOrNull()?.id
        out += LibItem(ItemKind.Artist, "artist:${a.id}", a.id.toString(), a.name, "Artist", a.name, cover, ts.maxOfOrNull { it.id } ?: 0, sum(ts), a.track_count)
    }
    for (t in tracks) if (!isAlbum(t.album_id)) out += songItem(t, plays(t))
    return out
}

fun songItem(t: Track, played: Int = 0): LibItem {
    val artist = t.artist ?: t.album_artist ?: "Unknown artist"
    return LibItem(ItemKind.Song, "song:${t.id}", t.id.toString(), t.title ?: "Unknown song", "Song · $artist", artist, t.id, t.id, played, 1, t.nameParts())
}

enum class LibFilter(val label: String) { All("All"), Playlists("Playlists"), Albums("Albums"), Artists("Artists"), Songs("Songs") }

enum class LibSort(val label: String) { Played("Most played"), Added("Recently added"), Alpha("Alphabetical"), Creator("Creator") }

private fun kindsFor(f: LibFilter) = when (f) {
    LibFilter.All -> ItemKind.entries.toSet()
    LibFilter.Playlists -> setOf(ItemKind.Liked, ItemKind.Playlist)
    LibFilter.Albums -> setOf(ItemKind.Album)
    LibFilter.Artists -> setOf(ItemKind.Artist)
    LibFilter.Songs -> setOf(ItemKind.Song)
}

/** Only the chips the library has, so a small library isn't a row of empty filters. */
fun availableFilters(items: List<LibItem>, songCount: Int): List<LibFilter> = buildList {
    if (items.any { it.kind == ItemKind.Liked || it.kind == ItemKind.Playlist }) add(LibFilter.Playlists)
    if (items.any { it.kind == ItemKind.Album }) add(LibFilter.Albums)
    if (items.any { it.kind == ItemKind.Artist }) add(LibFilter.Artists)
    if (songCount > 0) add(LibFilter.Songs)
}

private fun fold(s: String) = java.text.Normalizer.normalize(s.lowercase(), java.text.Normalizer.Form.NFKD).replace(Regex("\\p{Mn}+"), "")

fun filterItems(items: List<LibItem>, filter: LibFilter, query: String = ""): List<LibItem> {
    val q = fold(query.trim())
    val kinds = if (filter == LibFilter.Songs) ItemKind.entries.toSet() else kindsFor(filter)
    return items.filter { it.kind in kinds && (q.isEmpty() || fold(it.title).contains(q) || fold(it.creator).contains(q)) }
}

/** On a tie, the album or song itself comes before a playlist that holds it. */
private fun direct(x: LibItem) = if (x.kind == ItemKind.Album || x.kind == ItemKind.Song) 0 else 1

private val alpha = Comparator<LibItem> { a, b -> String.CASE_INSENSITIVE_ORDER.compare(a.title, b.title) }

/** Liked songs stays pinned on top. */
fun sortItems(items: List<LibItem>, sort: LibSort): List<LibItem> {
    val cmp: Comparator<LibItem> = when (sort) {
        LibSort.Played -> compareByDescending<LibItem> { it.played }.thenBy { direct(it) }.thenByDescending { it.added }.then(alpha)
        LibSort.Added -> compareByDescending<LibItem> { it.added }.then(alpha)
        LibSort.Alpha -> alpha
        LibSort.Creator -> compareBy<LibItem> { if (it.creator.isEmpty()) "￿" else it.creator.lowercase() }.then(alpha)
    }
    return items.filter { it.kind == ItemKind.Liked } + items.filter { it.kind != ItemKind.Liked }.sortedWith(cmp)
}

fun sortSongs(tracks: List<Track>, sort: LibSort, plays: (Track) -> Int, query: String = ""): List<Track> {
    val q = fold(query.trim())
    val list = if (q.isEmpty()) tracks else tracks.filter { t -> listOf(t.title, t.artist ?: t.album_artist, t.album).any { it != null && fold(it).contains(q) } }
    val title = { t: Track -> (t.title ?: "").lowercase() }
    val artist = { t: Track -> (t.artist ?: t.album_artist ?: "￿").lowercase() }
    return when (sort) {
        LibSort.Played -> list.sortedWith(compareByDescending<Track> { plays(it) }.thenByDescending { it.id })
        LibSort.Added -> list.sortedByDescending { it.id }
        LibSort.Alpha -> list.sortedBy(title)
        LibSort.Creator -> list.sortedWith(compareBy(artist).thenBy(title))
    }
}

/** Home's tiles: most played first, then Liked songs, then the newest. */
fun homeTiles(items: List<LibItem>, max: Int = 8): List<LibItem> =
    items.filter { it.kind != ItemKind.Artist && !(it.kind == ItemKind.Liked && it.count == 0) }
        .sortedWith(
            compareByDescending<LibItem> { it.played }
                .thenBy { if (it.played > 0) direct(it) else 0 }
                .thenBy { if (it.kind == ItemKind.Liked) 0 else 1 }
                .thenByDescending { it.added },
        )
        .take(max)

/** Artists you play most, then the ones with the most songs. */
fun topArtists(items: List<LibItem>, max: Int = 12): List<LibItem> =
    items.filter { it.kind == ItemKind.Artist }
        .sortedWith(compareByDescending<LibItem> { it.played }.thenByDescending { it.count }.then(alpha))
        .take(max)
