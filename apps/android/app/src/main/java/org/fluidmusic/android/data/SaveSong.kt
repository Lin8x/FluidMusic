package org.fluidmusic.android.data

// Saving a song that isn't in your library yet, from wherever you see it. The
// same rules as the desktop app's saveSong.ts: YouTube and SoundCloud songs go
// through the downloader, songs from free music sites and plugins are saved by
// the server straight away.

sealed interface SaveWay {
    /** With yt-dlp, from the song's page. */
    data class Site(val service: String, val url: String) : SaveWay
    data class Free(val id: String) : SaveWay
}

private val SITE_SONGS = setOf("youtube", "soundcloud")

/** How a song online is saved, or null when it can't be (your own songs, radio, podcasts, Spotify). */
fun saveWay(t: Track): SaveWay? {
    val e = t.external ?: return null
    // "yt-<video>" plays from YouTube; "info-<service>-<id>" is a search result shown in Song info.
    val service = when {
        e.id.startsWith("yt-") -> "youtube"
        e.id.startsWith("info-") -> e.id.removePrefix("info-").substringBefore('-')
        else -> return SaveWay.Free(e.id)
    }
    val page = e.page ?: return null
    return if (service in SITE_SONGS) SaveWay.Site(service, page) else null
}

enum class SaveIs { New, Failed, Off, Saving, Saved, Have }

/** Where saving a song stands, and what its button says. */
data class SaveState(val at: SaveIs, val pct: Int = 0) {
    val busyOrDone: Boolean get() = at == SaveIs.Saving || done
    val done: Boolean get() = at == SaveIs.Saved || at == SaveIs.Have
    val label: String
        get() = when (at) {
            SaveIs.New -> "Save song"
            SaveIs.Failed -> "Try saving again"
            SaveIs.Off -> "Turn on downloads to save"
            SaveIs.Saving -> if (pct > 0) "Saving $pct%" else "Saving…"
            SaveIs.Saved -> "Saved"
            SaveIs.Have -> "In your library"
        }
}

/** For a song from YouTube or SoundCloud. [have]: it's one of your songs. Null when the downloader can't run here. */
fun siteSaveState(url: String, jobs: List<PhoneJob>, have: Boolean, ready: Boolean, supported: Boolean): SaveState? {
    val key = sourceKey(url)
    // A saved video is not the song, so only the song's own download counts.
    val j = jobs.firstOrNull { !it.video && (it.url == url || (key != null && sourceKey(it.url) == key)) }
    return when {
        j?.state == "queued" || j?.state == "running" -> SaveState(SaveIs.Saving, j.progress.toInt())
        j?.state == "done" -> SaveState(if (j.duplicate) SaveIs.Have else SaveIs.Saved)
        have -> SaveState(SaveIs.Have)
        !ready -> if (supported) SaveState(SaveIs.Off) else null
        else -> SaveState(if (j?.state == "failed") SaveIs.Failed else SaveIs.New)
    }
}

/** For a song from a free music site or a plugin. */
fun freeSaveState(id: String, saving: Set<String>, saved: Set<String>, have: Boolean): SaveState = SaveState(
    when {
        id in saving -> SaveIs.Saving
        id in saved -> SaveIs.Saved
        have -> SaveIs.Have
        else -> SaveIs.New
    },
)
