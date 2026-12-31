package org.fluidmusic.android.data

// Whether a song found online is one you already have, so it isn't
// downloaded twice. The same rules as the desktop app's owned.ts and the
// server's owned.rs (which checks again before it files a download).
//
// A result is yours when one of your songs came from the same page (the
// YouTube video, the SoundCloud track), or has the same name by the same
// artist. Words like "Official Video" or "Remastered" don't make a different
// song; "Live", "Remix" or "Acoustic" do.

private val NOISE = Regex(
    "\\b(official|music|video|audio|lyrics?|visuali[sz]er|hd|hq|4k|1080p|720p|explicit|clean|mv|m/v|remaster(ed)?|full|song|single|topic|vevo|color coded|with|ft|feat|prod|by|from)\\b",
)
private val BRACKET = Regex("[(\\[]([^)\\]]*)[)\\]]")
private val NON_WORD = Regex("[^\\p{L}\\p{N}]+")

/** A song's name for comparing: folded, without brackets that only say "Official Video" and the like. */
fun songKey(title: String?): String {
    var t = foldText(title ?: "")
    t = BRACKET.replace(t) { m ->
        val inner = m.groupValues[1]
        val left = NON_WORD.replace(NOISE.replace(inner.replace(Regex("\\d+"), " "), " "), "")
        if (left.isEmpty()) " " else " $inner "
    }
    t = t.replace(Regex("\\s+-\\s+(\\d{4}\\s+)?remaster(ed)?(\\s+\\d{4})?(\\s+version)?\\s*$"), "")
    t = t.replace(Regex("\\s+-\\s+official\\s+(music\\s+)?(video|audio)\\s*$"), "")
    return NON_WORD.replace(t, " ").trim()
}

/** An artist's name for comparing: folded, without " - Topic" and "VEVO". */
fun artistKey(artist: String?): String =
    NON_WORD.replace(
        foldText(artist ?: "").replace(Regex("\\s*-\\s*topic\\s*$"), "").replace(Regex("vevo\\s*$"), "").replace("&", " and "),
        " ",
    ).trim()

/** The same page however its address is written: a YouTube video's id, or host and path. */
fun sourceKey(url: String?): String? {
    if (url.isNullOrBlank()) return null
    val u = runCatching { java.net.URI(url.trim()) }.getOrNull() ?: return null
    // A song or playlist from an import that has no page of its own (Bring.kt).
    if (u.scheme in setOf("find", "none", "import")) return u.rawSchemeSpecificPart.lowercase()
    val host = (u.host ?: return null).lowercase().removePrefix("www.").removePrefix("m.").removePrefix("music.")
    val path = u.path ?: ""
    var id: String? = null
    if (host == "youtu.be") {
        id = path.trim('/').substringBefore('/')
    } else if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
        id = u.rawQuery?.split('&')?.firstOrNull { it.startsWith("v=") }?.removePrefix("v=")
        if (id == null) {
            val seg = path.trim('/').split('/')
            if (seg.size >= 2 && seg[0] in setOf("shorts", "embed", "live", "v")) id = seg[1]
        }
    }
    if (id != null && Regex("^[A-Za-z0-9_-]{11}$").matches(id)) return "youtube:$id"
    return host + path.trimEnd('/').lowercase()
}

/** What a result says it is: YouTube often puts "Artist - Song" in the title. */
fun songOf(title: String, artist: String?): Pair<String, String> {
    val m = Regex("^(.+?)\\s+[-–—]\\s+(.+)$").find(title)
    return if (m != null) m.groupValues[2] to m.groupValues[1] else title to (artist ?: "")
}

/** Whether two artist names are the same artist ("Björk" and "Björk & Thom Yorke" count). */
fun sameArtist(a: String?, b: String?): Boolean {
    val x = artistKey(a)
    val y = artistKey(b)
    if (x.isEmpty() || y.isEmpty()) return false
    return x == y || " $x ".contains(" $y ") || " $y ".contains(" $x ")
}

/** Your songs, ready to look things up in. */
class OwnedIndex(tracks: List<Track>) {
    private val bySource = HashMap<String, Track>()
    private val byName = HashMap<String, MutableList<Track>>()

    init {
        for (t in tracks) {
            sourceKey(t.source)?.let { bySource.putIfAbsent(it, t) }
            val k = songKey(t.title)
            if (k.isNotEmpty()) byName.getOrPut(k) { mutableListOf() }.add(t)
        }
    }

    /** Your copy of a song found online, if you have one. */
    fun copyOf(url: String?, title: String?, artist: String?, durationMs: Long? = null): Track? {
        sourceKey(url)?.let { k -> bySource[k]?.let { return it } }
        val tries = buildList {
            add((title ?: "") to (artist ?: ""))
            if (title != null) add(songOf(title, artist))
        }
        for ((t, a) in tries) {
            val list = byName[songKey(t)] ?: continue
            list.firstOrNull { sameArtist(it.artist ?: it.album_artist, a) && closeLength(it.duration_ms, durationMs) }?.let { return it }
        }
        return null
    }

    fun copyOf(h: ExternalHit): Track? = copyOf(h.url, h.title, h.artist, h.duration_ms)

    private fun closeLength(a: Long, b: Long?): Boolean = a <= 0 || b == null || b <= 0 || kotlin.math.abs(a - b) <= 45_000
}
