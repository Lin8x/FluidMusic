package org.fluidmusic.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import org.fluidmusic.android.R
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.foldText
import org.fluidmusic.android.data.wordsOf

// The search in an album, a playlist and Liked songs, which stays in view
// while you scroll. The same as the desktop app's TrackList.

/** How long a list has to be to get a search. */
private const val FIND_FROM = 10

/** The places of the songs with these words in their name, artist or album. */
fun songsWith(list: List<Track>, words: String): List<Int> {
    val want = wordsOf(words)
    if (want.isEmpty()) return list.indices.toList()
    return list.indices.filter { i ->
        val hay = foldText("${list[i].displayTitle} ${list[i].artist.orEmpty()} ${list[i].album.orEmpty()}")
        want.all { it in hay }
    }
}

class FindSongs(val words: String, val type: (String) -> Unit, val shown: List<Int>, val total: Int)

/** What the search leaves of [list]; [key] is the page it's on. */
@Composable
fun rememberFind(key: Any, list: List<Track>): FindSongs {
    var words by remember(key) { mutableStateOf("") }
    val shown = remember(list, words) { songsWith(list, words) }
    return FindSongs(words, { words = it }, shown, list.size)
}

/** The search, above a longer list. */
fun LazyListScope.findSongs(f: FindSongs) {
    if (f.total <= FIND_FROM) return
    stickyHeader(key = "find-songs") {
        Column(Modifier.fillMaxWidth().background(P.pal.bg.color()).padding(vertical = 8.dp)) {
            val hint = stringResource(R.string.bring_missingFind)
            if (LocalTv.current) TvTextField(f.words, f.type, hint) else Field(f.words, f.type, hint)
            if (f.words.isNotBlank()) Muted(if (f.shown.isEmpty()) "No songs match." else "${f.shown.size} of ${songCount(f.total)}", modifier = Modifier.padding(top = 6.dp))
        }
    }
}
