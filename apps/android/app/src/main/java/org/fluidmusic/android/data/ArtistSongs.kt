package org.fluidmusic.android.data

// Adding songs to an artist's page: credit songs you already have to the
// artist, or find their songs online that you don't have yet. The same rules as
// the desktop app's lib/artistSongs.ts.

private val BRACKETS = Regex("\\s*[(\\[].*?[)\\]]\\s*")
private val VERSION = Regex("\\s+-\\s+.*(remaster|version|edit|mix|live|mono|stereo).*$")
private val NOT_WORD = Regex("[^\\p{L}\\p{N}]+")

/** A song's name for comparing: folded, with "(Live)", "[Remastered]", "- 2011 Remaster" and the like left out. */
fun bareTitle(title: String?): String =
    foldText(title ?: "").replace(BRACKETS, " ").replace(VERSION, "").replace(NOT_WORD, " ").trim()

/** Whether a result is by the artist: their name is in its artist (or, for a video, its title). */
fun isBy(name: String, artist: String?, title: String? = null): Boolean {
    val n = bareTitle(name)
    if (n.isEmpty()) return false
    val a = bareTitle(artist)
    if (a.isNotEmpty() && (a == n || " $a ".contains(" $n "))) return true
    // YouTube often names the uploader something else and puts "Artist - Song" in the title.
    return title != null && " ${bareTitle(title)} ".startsWith(" $n ")
}

/** Whether you already have this song: one of the artist's songs has the same name. */
fun alreadyHave(owned: List<String?>, title: String?): Boolean {
    val t = bareTitle(title)
    if (t.isEmpty()) return false
    return owned.any { o ->
        val b = bareTitle(o)
        b.isNotEmpty() && (b == t || " $t ".contains(" $b "))
    }
}

/** Songs you could credit to the artist: not theirs yet, matching the typed words (in the title, artist or album). */
fun creditable(all: List<Track>, name: String, words: String): List<Track> {
    // Only the exact name (any case) is already theirs: "Bjork" for "Björk" is worth fixing.
    val n = name.trim().lowercase()
    val w = foldText(words).split(Regex("\\s+")).filter { it.isNotEmpty() }
    return all.filter { t ->
        if (t.artist != null && t.artistNames.any { it.trim().lowercase() == n }) return@filter false
        if (w.isEmpty()) return@filter true
        val hay = foldText("${t.title ?: ""} ${t.artist ?: ""} ${t.album ?: ""}")
        w.all { it in hay }
    }
}
