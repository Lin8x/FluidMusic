package org.fluidmusic.android.data

/** What a music folder is doing: shown next to it wherever the library lists its folders. */
enum class FolderState { Scanning, Songs, Empty, Missing, Blocked }

fun folderState(f: LibraryFolder, scanning: Boolean): FolderState = when {
    !f.exists -> FolderState.Missing
    !f.readable -> FolderState.Blocked
    f.songs > 0 -> FolderState.Songs
    scanning -> FolderState.Scanning
    else -> FolderState.Empty
}

/** "/storage/emulated/0/Music" → "Music". */
fun folderName(path: String): String = path.split('/', '\\').lastOrNull { it.isNotEmpty() } ?: path

/** Paths on a phone read better without the storage prefix: "/storage/emulated/0/Music" → "Internal storage › Music". */
fun friendlyPath(path: String): String {
    val internal = Regex("^/storage/emulated/\\d+/?")
    if (internal.containsMatchIn(path)) {
        val rest = path.replace(internal, "").trimEnd('/')
        return if (rest.isEmpty()) "Internal storage" else "Internal storage › " + rest.replace("/", " › ")
    }
    val card = Regex("^/storage/([0-9A-F]{4}-[0-9A-F]{4})/?").find(path)
    if (card != null) {
        val rest = path.substring(card.range.last + 1).trimEnd('/')
        return if (rest.isEmpty()) "SD card" else "SD card › " + rest.replace("/", " › ")
    }
    return path
}

/** One line about all the folders together. */
fun sourcesSummary(list: List<LibraryFolder>, scanning: Boolean): String {
    if (list.isEmpty()) return "No music folders yet. Add the folder where you keep your music."
    val songs = list.sumOf { it.songs }
    val folders = if (list.size == 1) "1 folder" else "${list.size} folders"
    if (scanning && list.any { folderState(it, true) == FolderState.Scanning }) return "Reading $folders…"
    if (songs == 0) return if (list.size == 1) "No music found in this folder yet." else "No music found in these folders yet."
    return "$songs ${if (songs == 1) "song" else "songs"} from $folders"
}
