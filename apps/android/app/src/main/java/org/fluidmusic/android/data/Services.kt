package org.fluidmusic.android.data

import kotlinx.serialization.Serializable

// Settings › Services: the outside services your library can use, each with
// its own switch and settings. Every one goes through your library (on this
// phone or your server), and every lookup is listed under Privacy. The rules
// here decide what Search, Home, Radio and Podcasts use.

/** What you chose for one service. Missing values use the defaults. */
@Serializable
data class ServicePrefs(
    /** In your list of services (false after Remove; Add a service brings it back). */
    val added: Boolean = true,
    val on: Boolean = true,
    /** Include it when you search. */
    val search: Boolean = true,
    /** Let it fill shelves on Home. */
    val home: Boolean = true,
)

/** A service FluidMusic can use. */
data class Service(
    val id: String,
    val name: String,
    /** One line on what it's for. */
    val line: String,
    /** What it does, in a sentence or two. */
    val what: String,
    /** What leaves your device when it's used. */
    val sends: String,
    val caps: List<String>,
    val color: Long,
    /** Has a "Use in search" switch. */
    val searchable: Boolean = false,
    /** Has a "Suggestions on Home" switch. */
    val homeShelves: Boolean = false,
)

object ServiceIds {
    const val FREE = "free"
    const val RADIO = "radio"
    const val PODCASTS = "podcasts"
    const val LYRICS = "lyrics"
    const val DETAILS = "details"
}

val SERVICES = listOf(
    Service(
        ServiceIds.FREE, "Free music", "Jamendo, ccMixter, Internet Archive",
        "Free and Creative Commons songs you can play and download into your library, with the license saved in the tags. Also adds songs you don't have yet to your mixes and New to you.",
        "The words you type in Search, and genre and artist names for suggestions. Never what you play or who you are.",
        listOf("Search", "Play", "Download"), 0xFF34C759, searchable = true, homeShelves = true,
    ),
    Service(
        ServiceIds.RADIO, "Radio Browser", "Over 40,000 internet radio stations",
        "Live internet radio from the free Radio Browser directory. Free, with nothing to set up.",
        "The station names and genres you look for. Stations play through your library.",
        listOf("Radio", "Search"), 0xFFFF9F0A, searchable = true, homeShelves = true,
    ),
    Service(
        ServiceIds.PODCASTS, "Podcasts", "Any podcast, or any RSS feed",
        "Find shows, follow them and play their episodes. New episodes show up on their own.",
        "The words you search for and the feeds you follow.",
        listOf("Play", "Search"), 0xFFBF5AF2,
    ),
    Service(
        ServiceIds.LYRICS, "LRCLIB", "Synced lyrics",
        "Looks up lyrics when a song doesn't have them in its file, synced to the music when it can.",
        "The title, artist, album and length of the song.",
        listOf("Lyrics"), 0xFF0A84FF,
    ),
    Service(
        ServiceIds.DETAILS, "Song details", "MusicBrainz, iTunes, Deezer and more",
        "Finds the right title, artist, album, year and track number for a song when you edit its details.",
        "The artist and title you search for, only when you tap Search.",
        listOf("Metadata"), 0xFF30D158,
    ),
)

fun serviceOf(id: String): Service? = SERVICES.firstOrNull { it.id == id }

/** Your choices for [id]. Free music and lyrics keep their older switches, so they stay in sync with other devices. */
fun Settings.prefs(id: String): ServicePrefs {
    val p = services[id] ?: ServicePrefs()
    return when (id) {
        ServiceIds.FREE -> p.copy(on = discover)
        ServiceIds.LYRICS -> p.copy(on = lyricsOnline)
        else -> p
    }
}

/** The service is in your list and switched on. */
fun Settings.usable(id: String): Boolean = prefs(id).let { it.added && it.on }

/** Search may use it. */
fun Settings.inSearch(id: String): Boolean = usable(id) && prefs(id).search

/** Home may show it. */
fun Settings.onHome(id: String): Boolean = usable(id) && prefs(id).home

/** Changes your choices for [id]. */
fun Settings.withService(id: String, f: (ServicePrefs) -> ServicePrefs): Settings {
    val p = f(prefs(id))
    val s = copy(services = services + (id to p))
    return when (id) {
        ServiceIds.FREE -> s.copy(discover = p.on)
        ServiceIds.LYRICS -> s.copy(lyricsOnline = p.on)
        else -> s
    }
}

/** Services in your list, and those you can add back. */
fun Settings.addedServices(): List<Service> = SERVICES.filter { prefs(it.id).added }
fun Settings.servicesToAdd(): List<Service> = SERVICES.filter { !prefs(it.id).added }

/** Why a service that needs the internet can't answer right now, or null when it can. */
enum class Blocked { Decoy, Off, NoServer, Offline, ServerDown }

/**
 * [local] is true when the library runs on this phone: then it needs this phone's
 * internet. A server on the same Wi-Fi may still have its own.
 */
fun blockedReason(decoy: Boolean, usable: Boolean, hasLibrary: Boolean, local: Boolean, net: NetState): Blocked? = when {
    decoy -> Blocked.Decoy
    !usable -> Blocked.Off
    !hasLibrary -> Blocked.NoServer
    net == NetState.NoConnection || (local && net == NetState.NoInternetServer) -> Blocked.Offline
    net == NetState.ServerDown -> Blocked.ServerDown
    else -> null
}

/** What to say when [name] can't be used, and the button that fixes it. */
fun blockedText(b: Blocked, name: String): String = when (b) {
    Blocked.Decoy -> "$name isn't available in this mode."
    Blocked.Off -> "$name is turned off. Turn it on in Settings › Services."
    Blocked.NoServer -> "$name works through your library. Connect a server or use the music on this phone first."
    Blocked.Offline -> "No internet right now. $name comes back on its own when you reconnect."
    Blocked.ServerDown -> "Can't reach your server, and $name goes through it. It comes back when the server answers."
}
