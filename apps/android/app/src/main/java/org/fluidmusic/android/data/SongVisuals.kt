package org.fluidmusic.android.data

import androidx.compose.runtime.mutableStateMapOf

/**
 * The background visual chosen for each song, kept in the library file with
 * the song (so it comes back after a reinstall, and other devices on the
 * same library see it).
 */
object SongVisuals {
    /** Song id to visual, for the library they were loaded from. */
    val chosen = mutableStateMapOf<Long, String>()
    private var loadedFrom: String? = null

    /** Loads the choices from [api]'s library, once per library. */
    suspend fun load(api: Api, again: Boolean = false) {
        if (!again && loadedFrom == api.conn.url) return
        val got = runCatching { api.visuals() }.getOrNull() ?: return
        chosen.clear()
        chosen.putAll(got.mapNotNull { (id, v) -> visualOrNull(v)?.let { id to it } })
        loadedFrom = api.conn.url
    }

    /** The visual chosen for this song, or null to follow the setting. */
    fun of(t: Track?): String? = t?.takeIf { it.isLibrary }?.let { chosen[it.id] }

    /** Chooses a song's visual (null: follow the setting). Throws [ApiException] when the library refuses. */
    suspend fun set(api: Api, id: Long, visual: String?) {
        api.setVisual(id, visual)
        if (visual == null) chosen.remove(id) else chosen[id] = visual
    }
}
