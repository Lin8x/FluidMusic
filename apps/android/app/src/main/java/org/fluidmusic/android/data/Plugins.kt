package org.fluidmusic.android.data

import kotlinx.serialization.Serializable

// Plugins: import tools, free music sources and lyrics sites that your server
// runs (see server/src/plugins). This app only shows them, turns them on and
// off, and asks them for songs, playlists and lyrics. Plugins are never used
// in decoy mode, and every site they reach is listed in Privacy.

@Serializable
data class PluginField(
    val key: String,
    val label: String,
    val secret: Boolean = false,
    val help: String? = null,
    /** The value, except secrets: those only say whether they're set. */
    val value: String? = null,
    val set: Boolean = false,
)

/** One plugin, installed or in the catalog. `kind` is Import, Source or Lyrics. */
@Serializable
data class PluginView(
    val id: String,
    val name: String,
    val by: String = "",
    val version: String = "",
    val kind: String = "Source",
    val about: String = "",
    val perms: List<String> = emptyList(),
    /** Came with FluidMusic and was reviewed. */
    val reviewed: Boolean = true,
    val installed: Boolean = false,
    val on: Boolean = false,
    val crashes: Int = 0,
    val error: String? = null,
    val settings: List<PluginField> = emptyList(),
    val color: String = "#30B0C7",
)

@Serializable
data class PluginList(val installed: List<PluginView> = emptyList(), val catalog: List<PluginView> = emptyList())

@Serializable
data class PluginFileResult(val installed: Boolean = false, val plugin: PluginView)

@Serializable
data class PluginProblem(val plugin: String, val name: String = "", val error: String = "")

@Serializable
data class PluginSongs(
    val suggestions: List<Suggestion> = emptyList(),
    val lookups: List<Lookup> = emptyList(),
    val problems: List<PluginProblem> = emptyList(),
)

@Serializable
data class PluginLyrics(val lyrics: String? = null, val source: String? = null, val lookups: List<Lookup> = emptyList())

@Serializable
data class PluginImportRequest(val url: String, val spotify: ExternalKey? = null, val soundcloud: ExternalKey? = null)

fun kindLabel(kind: String) = when (kind) {
    "Import" -> "Import"
    "Lyrics" -> "Lyrics"
    else -> "Music source"
}

enum class PluginState { On, Off, Waiting, Stopped }

/** What its row says: on, off, needs settings, or stopped after errors. */
fun pluginStatus(p: PluginView): Pair<String, PluginState> = when {
    p.error != null && !p.on -> "Turned off after ${p.crashes} errors in a row: ${p.error}" to PluginState.Stopped
    !p.on -> "Off" to PluginState.Off
    p.settings.any { !it.set } -> "Needs its settings" to PluginState.Waiting
    p.error != null -> "Last try failed: ${p.error}" to PluginState.Waiting
    else -> "On" to PluginState.On
}

/** Spotify and SoundCloud keys from Settings › Services, for playlist links. */
fun Settings.importRequest(url: String): PluginImportRequest {
    fun key(id: String) = prefs(id).takeIf { it.on && it.hasKey }?.let { ExternalKey(it.clientId.trim(), it.clientSecret.trim()) }
    return PluginImportRequest(url.trim(), key(ServiceIds.SPOTIFY), key(ServiceIds.SOUNDCLOUD))
}

/** Looks like a playlist or album link someone pasted. */
fun isLink(s: String) = Regex("""^https://[^\s/]+\.[^\s/]+/\S+$""").matches(s.trim())
