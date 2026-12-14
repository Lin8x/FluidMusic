package org.fluidmusic.android.data

// Settings › Sources: services (switches kept in your profile) and plugins
// (run by your library) in one list, grouped by what they do for you rather
// than by how they're built. Same groups as the web app's lib/sourceGroups.ts.

data class SourceGroup(
    val id: String,
    val title: String,
    val sub: String,
    /** Service ids (Services.kt), in order. */
    val services: List<String>,
    /** Plugin ids (server/src/plugins/builtin.rs), in order. */
    val plugins: List<String>,
)

val SOURCE_GROUPS = listOf(
    SourceGroup(
        "stream",
        "Search and play online",
        "Songs, live radio and podcasts that play from the internet.",
        listOf(ServiceIds.YOUTUBE, ServiceIds.SPOTIFY, ServiceIds.SOUNDCLOUD, ServiceIds.RADIO, ServiceIds.PODCASTS),
        emptyList(),
    ),
    SourceGroup(
        "free",
        "Free music you can keep",
        "Free and Creative Commons songs you can download into your library, with the license saved in the tags.",
        listOf(ServiceIds.FREE),
        listOf("archive", "jamendo", "ccmixter", "audius", "fma", "soundcloud-free"),
    ),
    SourceGroup(
        "import",
        "Import playlists",
        "Copies a playlist from another app and matches it to your music.",
        emptyList(),
        listOf("links"),
    ),
    SourceGroup(
        "lyrics",
        "Lyrics and song details",
        "Fills in what your files are missing.",
        listOf(ServiceIds.LYRICS, ServiceIds.DETAILS),
        listOf("lyrics-ovh"),
    ),
    SourceGroup(
        "own",
        "Your own servers",
        "Music you keep somewhere else, such as Nextcloud.",
        emptyList(),
        listOf("nextcloud"),
    ),
)

/** Plugin ids that belong to a group; any other installed plugin came from a file. */
val GROUPED_PLUGINS: Set<String> = SOURCE_GROUPS.flatMap { it.plugins }.toSet()
