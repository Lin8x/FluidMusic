package org.fluidmusic.android.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.delay
import org.fluidmusic.android.data.ListeningStyle
import org.fluidmusic.android.data.Rewind
import org.fluidmusic.android.data.buildRewind
import org.fluidmusic.android.data.rewindYears
import java.text.NumberFormat
import java.time.Month
import java.time.format.TextStyle
import java.util.Locale

/** Opens the Rewind stories over everything else. */
object RewindUi {
    var open by mutableStateOf(false)
}

private const val SLIDES = 6
private const val SLIDE_MS = 6500L

private val styleName = mapOf(
    ListeningStyle.Night to "The Night Owl",
    ListeningStyle.Morning to "The Early Bird",
    ListeningStyle.Daytime to "The Daytime Soundtracker",
    ListeningStyle.Evening to "The Evening Unwinder",
)

private fun styleSub(r: Rewind): String {
    val pct = Math.round(r.styleShare * 100)
    return when (r.style) {
        ListeningStyle.Night -> "$pct% of your plays came after 9 PM."
        ListeningStyle.Morning -> "$pct% of your plays came before 11 AM."
        ListeningStyle.Daytime -> "$pct% of your plays came between 11 AM and 5 PM."
        ListeningStyle.Evening -> "$pct% of your plays came between 5 and 9 PM."
    }
}

private fun n(x: Int) = NumberFormat.getIntegerInstance().format(x)
private fun plural(x: Int, word: String) = "${n(x)} $word${if (x == 1) "" else "s"}"
private fun month(i: Int, style: TextStyle = TextStyle.SHORT) = Month.of(i + 1).getDisplayName(style, Locale.getDefault())

/** The year's Rewind, or null with no history (and always in decoy mode). */
@Composable
fun rememberRewind(year: Int? = null): Rewind? {
    val app = LocalApp.current
    val history = app.viewData.history ?: emptyList()
    val tracks = app.visibleTracks
    if (app.inDecoy) return null
    return remember(history, tracks, year) {
        val y = year ?: rewindYears(history).firstOrNull() ?: return@remember null
        val genres = tracks.associate { it.id to it.genre }
        val artists = tracks.associate { t -> t.id to t.artists.orEmpty().map { it.name } }
        buildRewind(history, y, { genres[it] }, artistsOf = { artists[it].orEmpty() })
    }
}

/** "Your year in music" on Home. */
@Composable
fun RewindCard() {
    val r = rememberRewind() ?: return
    if (r.plays == 0) return
    val top = r.topSongs.firstOrNull()
    val times = top?.plays?.let { if (it == 1) "once" else plural(it, "time") } ?: ""
    Column(
        Modifier.fillMaxWidth().padding(top = 18.dp)
            .clip(RoundedCornerShape(20.dp))
            .background(Brush.linearGradient(listOf(Color(0xFF5E5CE6), Color(0xFFBF5AF2), Color(0xFFFF375F))))
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        T(r.year.toString(), 34.sp, FontWeight.ExtraBold, Color.White)
        T("YOUR YEAR IN MUSIC", 11.sp, FontWeight.Bold, Color.White.copy(alpha = .8f))
        T("Your Rewind is ready", 18.sp, FontWeight.Bold, Color.White)
        T(
            "${plural(r.minutes, "minute")}, ${plural(r.artists, "artist")} and one song you played $times: ${top?.title ?: ""}.",
            13.sp, color = Color.White.copy(alpha = .9f),
        )
        Spacer(Modifier.height(4.dp))
        Box(Modifier.clip(RoundedCornerShape(20.dp)).background(Color.White).tappable(RoundedCornerShape(20.dp)) { RewindUi.open = true }.padding(horizontal = 16.dp, vertical = 9.dp)) {
            T("Play my Rewind", 14.sp, FontWeight.Bold, Color.Black)
        }
    }
}

@Composable
fun RewindHost() {
    if (!RewindUi.open) return
    Dialog(onDismissRequest = { RewindUi.open = false }, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        RewindStories()
    }
}

@Composable
private fun RewindStories() {
    val app = LocalApp.current
    val years = remember(app.viewData.history) { rewindYears(app.viewData.history ?: emptyList()) }
    var year by remember { mutableStateOf(years.firstOrNull()) }
    val r = rememberRewind(year)
    var at by remember { mutableIntStateOf(-1) }
    var paused by remember { mutableStateOf(false) }
    LaunchedEffect(at, paused) {
        if (at < 0 || at >= SLIDES - 1 || paused) return@LaunchedEffect
        delay(SLIDE_MS)
        at += 1
    }
    val bg = Brush.verticalGradient(listOf(Color(0xFF1B1446), Color(0xFF3A0F3F), Color(0xFF0B0B10)))
    Box(Modifier.fillMaxSize().background(bg)) {
        if (r == null) {
            Column(Modifier.align(Alignment.Center).padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                T("Nothing to rewind yet", 22.sp, FontWeight.Bold, Color.White)
                T("Play some music and your year shows up here.", 14.sp, color = Color.White.copy(alpha = .8f))
            }
        } else if (at < 0) {
            CoverPage(r, years, onYear = { year = it }, onPlay = { at = 0 })
        } else {
            // Tap the left third for the previous story, the rest for the next.
            Row(Modifier.fillMaxSize()) {
                Box(Modifier.weight(1f).fillMaxHeight().tappable(RoundedCornerShape(0.dp)) { at = maxOf(0, at - 1) })
                Box(Modifier.weight(2f).fillMaxHeight().tappable(RoundedCornerShape(0.dp)) { at = minOf(SLIDES - 1, at + 1) })
            }
            Column(Modifier.fillMaxSize().statusBarsPadding().padding(16.dp)) {
                Row(Modifier.fillMaxWidth().padding(end = 44.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    repeat(SLIDES) { i ->
                        Box(Modifier.weight(1f).height(3.dp).clip(RoundedCornerShape(2.dp)).background(Color.White.copy(alpha = if (i <= at) .95f else .3f)))
                    }
                }
                Row(Modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    T("Rewind ${r.year}", 13.sp, FontWeight.SemiBold, Color.White, Modifier.weight(1f))
                    Box(Modifier.tappable { paused = !paused }.padding(horizontal = 10.dp, vertical = 6.dp)) {
                        T(if (paused) "Play" else "Pause", 13.sp, FontWeight.SemiBold, Color.White)
                    }
                }
                AnimatedContent(at, transitionSpec = { fadeIn() togetherWith fadeOut() }, label = "rewind", modifier = Modifier.weight(1f)) { i ->
                    Box(Modifier.fillMaxSize().padding(top = 20.dp), contentAlignment = Alignment.CenterStart) { Slide(r, i, again = { at = 0 }) }
                }
            }
        }
        IconButton(onClick = { RewindUi.open = false }, modifier = Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(6.dp)) {
            Icon(Icons.Filled.Close, "Close Rewind", tint = Color.White)
        }
    }
}

@Composable
private fun CoverPage(r: Rewind, years: List<Int>, onYear: (Int) -> Unit, onPlay: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(28.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        T("FLUIDMUSIC REWIND", 12.sp, FontWeight.Bold, Color.White.copy(alpha = .75f))
        T(r.year.toString(), 88.sp, FontWeight.ExtraBold, Color.White)
        T("Your year in music, made on your own device.", 15.sp, color = Color.White.copy(alpha = .85f), align = TextAlign.Center)
        if (years.size > 1) Row(Modifier.padding(top = 18.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            years.forEach { y ->
                val on = y == r.year
                Box(Modifier.clip(RoundedCornerShape(16.dp)).background(Color.White.copy(alpha = if (on) .95f else .15f)).tappable(RoundedCornerShape(16.dp)) { onYear(y) }.padding(horizontal = 14.dp, vertical = 7.dp)) {
                    T(y.toString(), 13.sp, FontWeight.SemiBold, if (on) Color.Black else Color.White)
                }
            }
        }
        Spacer(Modifier.height(26.dp))
        Box(Modifier.clip(RoundedCornerShape(26.dp)).background(Color.White).tappable(RoundedCornerShape(26.dp), onPlay).padding(horizontal = 26.dp, vertical = 13.dp)) {
            T("Play my Rewind", 16.sp, FontWeight.Bold, Color.Black)
        }
        T("About 30 seconds · tap the sides to skip", 12.sp, color = Color.White.copy(alpha = .6f), modifier = Modifier.padding(top = 12.dp))
    }
}

@Composable
private fun Slide(r: Rewind, i: Int, again: () -> Unit) {
    val white = Color.White
    val soft = Color.White.copy(alpha = .8f)
    when (i) {
        0 -> Column {
            T("You listened for", 18.sp, color = soft)
            T(n(r.minutes), 72.sp, FontWeight.ExtraBold, white)
            T("minutes, over ${plural(r.plays, "play")} of ${plural(r.songs, "song")}.", 16.sp, color = soft)
            val peak = maxOf(1, r.months.maxOrNull() ?: 1)
            Row(Modifier.fillMaxWidth().height(120.dp).padding(top = 22.dp), horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.Bottom) {
                r.months.forEach { m ->
                    Box(Modifier.weight(1f).fillMaxHeight(maxOf(.03f, m.toFloat() / peak)).clip(RoundedCornerShape(4.dp)).background(white.copy(alpha = .85f)))
                }
            }
            Row(Modifier.fillMaxWidth().padding(top = 6.dp)) {
                T(month(0), 11.sp, color = soft)
                T(if (r.peakMonth >= 0) "Your peak: ${month(r.peakMonth, TextStyle.FULL)}" else "", 11.sp, color = soft, modifier = Modifier.weight(1f), align = TextAlign.Center)
                T(month(11), 11.sp, color = soft)
            }
        }
        1 -> Column {
            Box(Modifier.size(140.dp).clip(RoundedCornerShape(70.dp)).background(Brush.radialGradient(listOf(Color(0xFFFFD60A), Color(0xFFFF375F), Color.Transparent))))
            Spacer(Modifier.height(24.dp))
            T("Your listening style", 18.sp, color = soft)
            T(styleName.getValue(r.style), 38.sp, FontWeight.ExtraBold, white)
            T(styleSub(r), 15.sp, color = soft)
        }
        2 -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            T("Top artists", 28.sp, FontWeight.ExtraBold, white)
            r.topArtists.forEachIndexed { k, a ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    T("${k + 1}", 22.sp, FontWeight.Bold, white, Modifier.width(30.dp))
                    Cover(a.trackId, a.name, 56.dp, round = true)
                    Column(Modifier.padding(start = 12.dp)) {
                        T(a.name, 17.sp, FontWeight.Bold, white, maxLines = 1)
                        T("${plural(a.plays, "play")} · ${a.minutes} min", 13.sp, color = soft)
                    }
                }
            }
        }
        3 -> {
            val song = r.topSongs.firstOrNull() ?: return
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                T("Your song of the year", 18.sp, color = soft)
                Spacer(Modifier.height(16.dp))
                Cover(song.trackId, song.title, 220.dp, 18.dp)
                Spacer(Modifier.height(16.dp))
                T(song.title, 30.sp, FontWeight.ExtraBold, white, align = TextAlign.Center, maxLines = 2)
                T(song.artist, 16.sp, color = soft)
                Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Chip(plural(song.plays, "play"))
                    Chip(plural(song.minutes, "minute"))
                }
            }
        }
        4 -> Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            T("Top songs", 28.sp, FontWeight.ExtraBold, white)
            r.topSongs.forEachIndexed { k, s -> Line(k, s.title, s.artist) }
            if (r.topAlbums.isNotEmpty()) {
                T("Top albums", 20.sp, FontWeight.Bold, white, Modifier.padding(top = 14.dp))
                r.topAlbums.forEachIndexed { k, a -> Line(k, a.name, a.artist ?: "") }
            }
            if (r.topGenres.isNotEmpty()) {
                T("Top genres", 20.sp, FontWeight.Bold, white, Modifier.padding(top = 14.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { r.topGenres.forEach { Chip(it.name) } }
            }
        }
        else -> Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp))
                    .background(Brush.linearGradient(listOf(Color(0xFF5E5CE6), Color(0xFFBF5AF2), Color(0xFFFF375F)))).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Row {
                    T("Rewind ${r.year}", 20.sp, FontWeight.ExtraBold, white, Modifier.weight(1f))
                    T("FluidMusic", 13.sp, FontWeight.SemiBold, soft)
                }
                Row {
                    Column(Modifier.weight(1f)) {
                        Muted2("TOP ARTISTS")
                        r.topArtists.take(3).forEachIndexed { k, a -> T("${k + 1} ${a.name}", 14.sp, FontWeight.SemiBold, white, maxLines = 1) }
                    }
                    Column(Modifier.weight(1f)) {
                        Muted2("TOP SONGS")
                        r.topSongs.take(3).forEachIndexed { k, s -> T("${k + 1} ${s.title}", 14.sp, FontWeight.SemiBold, white, maxLines = 1) }
                    }
                }
                Row {
                    Column(Modifier.weight(1f)) { Muted2("MINUTES"); T(n(r.minutes), 28.sp, FontWeight.ExtraBold, white) }
                    Column(Modifier.weight(1f)) { Muted2("STYLE"); T(styleName.getValue(r.style), 14.sp, FontWeight.SemiBold, white) }
                }
            }
            Spacer(Modifier.height(18.dp))
            Box(Modifier.clip(RoundedCornerShape(22.dp)).background(Color.White.copy(alpha = .15f)).tappable(RoundedCornerShape(22.dp), again).padding(horizontal = 20.dp, vertical = 10.dp)) {
                T("Watch again", 14.sp, FontWeight.Bold, white)
            }
            T("Made on this device from your history. Nothing is uploaded.", 12.sp, color = soft, modifier = Modifier.padding(top = 12.dp), align = TextAlign.Center)
        }
    }
}

@Composable
private fun Chip(text: String) {
    Box(Modifier.clip(RoundedCornerShape(14.dp)).background(Color.White.copy(alpha = .15f)).padding(horizontal = 12.dp, vertical = 6.dp)) {
        T(text, 13.sp, FontWeight.SemiBold, Color.White)
    }
}

@Composable
private fun Line(k: Int, title: String, sub: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        T("${k + 1}", 16.sp, FontWeight.Bold, Color.White, Modifier.width(26.dp))
        T(title, 16.sp, FontWeight.SemiBold, Color.White, Modifier.weight(1f, fill = false), maxLines = 1)
        T("  $sub", 14.sp, color = Color.White.copy(alpha = .7f), maxLines = 1)
    }
}

@Composable
private fun Muted2(text: String) = T(text, 10.sp, FontWeight.Bold, Color.White.copy(alpha = .75f))
