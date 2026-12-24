package org.fluidmusic.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.nameParts
import org.fluidmusic.android.data.EditLine
import org.fluidmusic.android.data.FoundLyrics
import org.fluidmusic.android.data.LyricsState
import org.fluidmusic.android.data.TranscribeJob
import org.fluidmusic.android.data.fromEditLines
import org.fluidmusic.android.data.lrcTime
import org.fluidmusic.android.data.toEditLines
import org.fluidmusic.android.playback.Playback

// Lyrics for a song: find them online (LRCLIB, lyrics plugins, the YouTube
// description and captions), have the library's computer listen to the song
// for them, or write them yourself and time each line while it plays.
// Opened from the lyrics on Now playing.

private const val FIND = "Find"
private const val WORDS = "Words"
private const val TIMING = "Timing"
private val BAD = Color(0xFFFF6961)

@Composable
fun LyricsScreen(id: Long, edit: Boolean = false) {
    val app = LocalApp.current
    val store = lyricsStore()
    val log = discovery()
    val scope = rememberCoroutineScope()
    val track = app.tracks.firstOrNull { it.id == id } ?: Playback.current?.takeIf { it.id == id && it.isLibrary }
    if (track == null) {
        Page {
            item { Back() }
            item { T("This song isn't in the library any more.", 16.sp, FontWeight.SemiBold) }
        }
        return
    }
    val manage = canManage(app)
    val saved = (store.state(track) as? LyricsState.Ok)?.lyrics
    val savedText = saved?.let { it.synced ?: it.plain }.orEmpty()

    var view by rememberSaveable(id) { mutableStateOf(if (edit && canManage(app)) WORDS else FIND) }
    // Editing: the words as text, and the same as lines while timing.
    var text by rememberSaveable(id) { mutableStateOf(savedText) }
    var from by rememberSaveable(id) { mutableStateOf<String?>(null) }
    var lines by remember(id) { mutableStateOf(toEditLines(savedText)) }
    var cur by remember(id) { mutableIntStateOf(0) }
    var saving by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }

    // Finding.
    var title by rememberSaveable(id) { mutableStateOf(track.title.orEmpty()) }
    var artist by rememberSaveable(id) { mutableStateOf(track.artist.orEmpty()) }
    var found by remember(id) { mutableStateOf<List<FoundLyrics>?>(null) }
    var searching by remember { mutableStateOf(false) }
    var openHit by remember(id) { mutableIntStateOf(0) }
    var canTime by remember(id) { mutableStateOf(false) }
    var job by remember(id) { mutableStateOf<TranscribeJob?>(null) }
    var listenErr by remember { mutableStateOf("") }

    fun edit(words: String, source: String?) {
        text = words
        from = source
        view = WORDS
        err = ""
    }

    fun toTiming() {
        lines = toEditLines(text)
        cur = lines.indexOfFirst { it.t == null }.coerceAtLeast(0)
        view = TIMING
    }

    fun toWords() {
        if (view == TIMING) text = fromEditLines(lines)
        view = WORDS
    }

    val search: () -> Unit = {
        val a = app.api
        if (a != null && store.online && !searching) {
            searching = true
            err = ""
            scope.launch {
                try {
                    val r = a.findLyrics(id, title, artist)
                    log.log(r.lookups)
                    found = r.found
                    canTime = r.can_time
                    openHit = 0
                } catch (e: Exception) {
                    err = e.message ?: "Couldn't search right now."
                    found = emptyList()
                } finally {
                    searching = false
                }
            }
        }
    }

    fun save(body: String) {
        val a = app.api ?: return
        saving = true
        err = ""
        scope.launch {
            try {
                val r = a.saveLyrics(id, body)
                store.reload(track)
                app.showToast(
                    when {
                        body.isBlank() -> "Lyrics removed"
                        r.saved_in == "file" -> "Lyrics saved into the song"
                        else -> "Lyrics saved with your library (the song's file can't be changed)"
                    },
                )
                Nav.back()
            } catch (e: Exception) {
                err = e.message ?: "Couldn't save the lyrics."
            } finally {
                saving = false
            }
        }
    }

    // Found lyrics with no times: saved as they are, then timed to the song
    // in the background (it carries on after leaving this screen).
    fun useAndTime(text: String) {
        val a = app.api ?: return
        saving = true
        err = ""
        scope.launch {
            try {
                a.saveLyrics(id, text)
                store.reload(track)
                app.showToast("Lyrics saved. Timing them to the song…")
                app.scope.launch {
                    try {
                        store.timeToSong(track, text, true)
                        app.showToast("Lyrics timed to the song")
                    } catch (e: Exception) {
                        app.showToast("Couldn't time the lyrics: ${e.message}")
                    }
                }
                Nav.back()
            } catch (e: Exception) {
                err = e.message ?: "Couldn't save the lyrics."
            } finally {
                saving = false
            }
        }
    }

    LaunchedEffect(id) { if (found == null && view == FIND) search() }
    // Listening goes on on the library's computer: check how it's doing.
    LaunchedEffect(id, job?.state == "running") {
        val a = app.api ?: return@LaunchedEffect
        if (job != null && job?.state != "running") return@LaunchedEffect
        if (job != null) delay(2000)
        while (true) {
            val got = runCatching { a.transcribeStatus(id) }.getOrNull() ?: break
            // Timing lyrics shares the same progress: it isn't listening.
            val j = if (got.kind == "time") got.copy(state = "idle", lyrics = null) else got
            job = j
            if (j.state != "running") break
            delay(2000)
        }
    }
    // The place in the song, for timing.
    var pos by remember { mutableDoubleStateOf(0.0) }
    LaunchedEffect(view) {
        while (view == TIMING) {
            pos = Playback.player.currentPosition / 1000.0
            delay(100)
        }
    }

    val pal = P.pal
    Page {
        item { Back() }
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TrackCover(track, 56.dp, 8.dp)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    T(if (from != null && view != FIND) "Lyrics from $from" else "Lyrics", 24.sp, FontWeight.ExtraBold)
                    ArtistLine(track.nameParts(app.knownArtists), before = track.displayTitle + " · ")
                }
            }
            Spacer(Modifier.height(14.dp))
            Seg(if (manage) listOf(FIND, WORDS, TIMING) else listOf(FIND), view) {
                when (it) {
                    FIND -> {
                        if (view == TIMING) text = fromEditLines(lines)
                        view = FIND
                        if (found == null) search()
                    }
                    WORDS -> toWords()
                    TIMING -> {
                        if (view != TIMING) toTiming()
                    }
                    else -> {}
                }
            }
            Spacer(Modifier.height(12.dp))
        }

        when (view) {
            FIND -> {
                if (!store.online) {
                    item { Muted("Turn on Find lyrics online in Settings › Privacy to look for lyrics. You can still write them yourself.", 14.sp) }
                } else {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (LocalTv.current) {
                                TvTextField(title, { title = it }, "Song title")
                                TvTextField(artist, { artist = it }, "Artist", onDone = search)
                            } else {
                                Field(title, { title = it.take(200) }, "Song title", onDone = search)
                                Field(artist, { artist = it.take(200) }, "Artist", onDone = search)
                            }
                            Btn(if (searching) "Searching…" else "Search", primary = true, enabled = !searching, onClick = search)
                        }
                        Spacer(Modifier.height(12.dp))
                        if (searching && found == null) Muted("Looking on LRCLIB, your lyrics plugins and the song's page…")
                        if (found?.isEmpty() == true && !searching) {
                            Muted("Nothing found. Try other words for the title or artist, or listen to the song for them below.")
                        }
                        if (err.isNotEmpty()) T(err, 13.sp, color = BAD)
                    }
                    itemsIndexed(found.orEmpty()) { i, f ->
                        Hit(f, open = openHit == i, manage = manage, onToggle = { openHit = if (openHit == i) -1 else i }, canTime = canTime, onUse = { if (f.synced == null && canTime) useAndTime(f.text) else save(f.text) }, onEdit = { edit(f.text, f.source) })
                    }
                }
                if (manage) item {
                    Listen(job, listenErr, onStart = {
                        val a = app.api
                        if (a != null) scope.launch {
                            listenErr = ""
                            try {
                                job = a.transcribe(id)
                            } catch (e: Exception) {
                                listenErr = e.message ?: "Couldn't start listening."
                            }
                        }
                    }, onCheck = { l -> edit(l, "listening to the song") })
                    Spacer(Modifier.height(16.dp))
                    Muted("Know the words? Type or paste them, then time each line while the song plays.", 13.sp)
                    Spacer(Modifier.height(8.dp))
                    Btn("Write them yourself") { edit(savedText, null) }
                }
            }

            WORDS -> {
                item {
                    Muted("One line of the song per line. Timed lines look like [01:02.35]words. Switch to Timing to time each line while the song plays.", 12.sp)
                    Spacer(Modifier.height(8.dp))
                    BasicTextField(
                        value = text,
                        onValueChange = { text = it.take(200_000) },
                        textStyle = TextStyle(color = pal.ink.color(), fontSize = 14.sp, fontFamily = FontFamily.Monospace, lineHeight = 21.sp),
                        cursorBrush = SolidColor(pal.accent.color()),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 280.dp).background(pal.ctl.color(), RoundedCornerShape(12.dp))
                            .border(1.dp, pal.line2.color(), RoundedCornerShape(12.dp)).padding(12.dp),
                        decorationBox = { inner ->
                            Box {
                                if (text.isEmpty()) Muted("Type or paste the lyrics here", 14.sp)
                                inner()
                            }
                        },
                    )
                }
            }

            TIMING -> {
                if (lines.isEmpty()) {
                    item { Muted("Write the words first, then come back here to time them.", 14.sp) }
                } else {
                    item {
                        Muted("Play the song and tap Time this line as each line starts. Tap a time to play from there.", 12.sp)
                        Spacer(Modifier.height(8.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            IconButton(onClick = { Playback.toggle() }) {
                                Icon(if (Playback.playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, if (Playback.playing) "Pause" else "Play", tint = pal.ink.color())
                            }
                            T(lrcTime(pos).trim('[', ']'), 15.sp, FontWeight.Bold, modifier = Modifier.widthIn(min = 72.dp))
                            Btn("From the top") {
                                Playback.seek(0)
                                cur = 0
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                        val autoStep = store.timing[id]
                        Btn(if (autoStep != null) "$autoStep…" else "Time automatically", enabled = autoStep == null) {
                            err = ""
                            scope.launch {
                                try {
                                    val next = toEditLines(store.timeToSong(track, fromEditLines(lines), false))
                                    lines = next
                                    cur = next.size
                                } catch (e: Exception) {
                                    err = "Couldn't time the lyrics: ${e.message}"
                                }
                            }
                        }
                        Muted("Lines up each line with the words heard in the song (YouTube's captions, or Whisper on the computer your library runs on). Check the times after.", 12.sp)
                        Spacer(Modifier.height(8.dp))
                        Btn(
                            if (cur < lines.size) "Time this line" else "Every line is timed",
                            primary = true, enabled = cur < lines.size, modifier = Modifier.fillMaxWidth(),
                        ) {
                            if (cur < lines.size) {
                                val now = (Playback.player.currentPosition / 1000.0 - 0.15).coerceAtLeast(0.0)
                                lines = lines.mapIndexed { j, l -> if (j == cur) l.copy(t = now) else l }
                                cur += 1
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                    }
                    itemsIndexed(lines) { i, l ->
                        TimedRow(
                            l, on = i == cur,
                            onPick = {
                                cur = i
                                l.t?.let { Playback.seek((it * 1000).toLong()) }
                            },
                            onNudge = { d -> lines = lines.mapIndexed { j, x -> if (j == i) x.copy(t = x.t?.let { (it + d).coerceAtLeast(0.0) }) else x } },
                            onClear = { lines = lines.mapIndexed { j, x -> if (j == i) x.copy(t = null) else x } },
                            onText = { v -> lines = lines.mapIndexed { j, x -> if (j == i) x.copy(text = v) else x } },
                        )
                    }
                }
            }
        }

        if (view != FIND) item {
            Spacer(Modifier.height(16.dp))
            val body = if (view == TIMING) fromEditLines(lines) else text
            val untimed = if (view == TIMING) lines.count { it.t == null } else 0
            if (untimed in 1 until lines.size) Muted("$untimed lines aren't timed yet and won't show while it plays.", 12.sp)
            if (err.isNotEmpty()) T(err, 13.sp, color = BAD)
            Spacer(Modifier.height(8.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn(if (saving) "Saving…" else "Save", primary = true, enabled = !saving && body.isNotBlank()) { save(body) }
                Btn("Cancel") { Nav.back() }
                if (savedText.isNotBlank() && from == null) Btn("Remove lyrics", danger = true, enabled = !saving) { save("") }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun Hit(f: FoundLyrics, open: Boolean, manage: Boolean, canTime: Boolean, onToggle: () -> Unit, onUse: () -> Unit, onEdit: () -> Unit) {
    val pal = P.pal
    val lines = (f.plain ?: f.text).split("\n").filter { it.isNotBlank() }
    Column(
        Modifier.fillMaxWidth().padding(bottom = 8.dp).border(1.dp, if (open) pal.line2.color() else pal.line.color(), RoundedCornerShape(12.dp)),
    ) {
        Column(Modifier.fillMaxWidth().tappable(RoundedCornerShape(12.dp), onToggle).padding(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                T(f.source, 15.sp, FontWeight.Bold)
                if (f.synced != null) {
                    Spacer(Modifier.width(8.dp))
                    Box(Modifier.border(1.dp, pal.line2.color(), RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 1.dp)) {
                        T("Timed", 11.sp, FontWeight.SemiBold, pal.ink2.color())
                    }
                }
            }
            Muted(f.detail.ifBlank { "${lines.size} lines" }, 12.sp, maxLines = 2)
        }
        if (open) {
            T(
                lines.take(40).joinToString("\n") + if (lines.size > 40) "\n…" else "",
                14.sp, color = pal.ink2.color(), modifier = Modifier.padding(horizontal = 12.dp),
            )
            if (manage) Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn(if (f.synced == null && canTime) "Use and time them" else "Use these", primary = true, onClick = onUse)
                Btn("Edit first", onClick = onEdit)
            }
            else Spacer(Modifier.height(12.dp))
        }
    }
}

@Composable
private fun Listen(job: TranscribeJob?, err: String, onStart: () -> Unit, onCheck: (String) -> Unit) {
    val pal = P.pal
    if (job == null) return
    Column(
        Modifier.fillMaxWidth().padding(top = 8.dp).border(1.dp, pal.line.color(), RoundedCornerShape(12.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        T("Listen to the song for its lyrics", 15.sp, FontWeight.Bold)
        val tool = job.transcriber
        val heard = job.lyrics?.let { it.synced ?: it.plain }.orEmpty()
        when {
            tool == null -> Muted(
                "Install Whisper on the computer your library runs on to have it write down the words it hears " +
                    "(for example: pipx install openai-whisper, or whisper.cpp). A phone's own library can't do this: " +
                    "connect to your computer's library to use it.",
            )
            job.state == "running" -> Muted("${job.step ?: "Listening"}… You can leave this screen and come back.")
            job.state == "done" -> {
                Muted("Heard ${toEditLines(heard).size} lines.")
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Btn("Check and save", primary = true) { onCheck(heard) }
                    Btn("Listen again", onClick = onStart)
                }
            }
            else -> {
                Muted("$tool on the computer your library runs on listens to the song and writes down the words with their times. It takes a minute or more, and you can check them before saving.")
                if (job.state == "failed" && job.error != null) T(job.error, 13.sp, color = BAD)
                Btn("Start listening", onClick = onStart)
            }
        }
        if (err.isNotEmpty()) T(err, 13.sp, color = BAD)
    }
}

@Composable
private fun TimedRow(l: EditLine, on: Boolean, onPick: () -> Unit, onNudge: (Double) -> Unit, onClear: () -> Unit, onText: (String) -> Unit) {
    val pal = P.pal
    Row(
        Modifier.fillMaxWidth().background(if (on) pal.accent.color().copy(alpha = .18f) else Color.Transparent, RoundedCornerShape(8.dp))
            .padding(horizontal = 6.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.tappable(RoundedCornerShape(6.dp), onPick).padding(horizontal = 4.dp, vertical = 6.dp)) {
            T(l.t?.let { lrcTime(it).trim('[', ']') } ?: "--:--.--", 12.sp, FontWeight.SemiBold, if (on) pal.ink.color() else pal.muted.color())
        }
        if (on && l.t != null) {
            listOf("−" to { onNudge(-0.1) }, "+" to { onNudge(0.1) }, "×" to onClear).forEach { (label, act) ->
                Box(
                    Modifier.padding(start = 4.dp).size(28.dp).tappable(RoundedCornerShape(6.dp), act).background(pal.ctl.color()),
                    contentAlignment = Alignment.Center,
                ) { T(label, 14.sp, FontWeight.Bold) }
            }
        }
        Spacer(Modifier.width(8.dp))
        BasicTextField(
            value = l.text,
            onValueChange = { onText(it.replace("\n", " ").take(500)) },
            singleLine = true,
            textStyle = TextStyle(color = pal.ink.color(), fontSize = 15.sp),
            cursorBrush = SolidColor(pal.accent.color()),
            modifier = Modifier.weight(1f).padding(vertical = 6.dp),
            decorationBox = { inner ->
                Box {
                    if (l.text.isEmpty()) Muted("♪", 15.sp)
                    inner()
                }
            },
        )
    }
}
