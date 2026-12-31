package org.fluidmusic.android.ui

// Artists' names, wherever they show up: tapping one opens the artist's page,
// never the song or card it's on. And the page of an artist you have no songs
// by. The same as the desktop app's ArtistLink.tsx and ArtistOnline.tsx.

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.ArtistProfile
import org.fluidmusic.android.data.ArtistTarget
import org.fluidmusic.android.data.NamePart
import org.fluidmusic.android.data.externalRequest
import org.fluidmusic.android.data.nameKey
import org.fluidmusic.android.data.plainName
import org.fluidmusic.android.playback.Playback

/** Opens an artist's page: yours if they're in your library, else the one by name. */
fun openArtist(app: AppState, a: ArtistTarget) {
    val name = plainName(a.name)
    val id = a.id ?: app.artistsByName[nameKey(name)]?.id
    Nav.go(if (id != null) Route.Artist(id) else Route.ArtistNamed(name))
}

/**
 * A line with artists' names to tap, and [rest] after them. On a TV the names
 * are plain text, so the remote doesn't stop at each one: the song's menu has
 * Go to artist.
 */
@Composable
fun ArtistLine(
    parts: List<NamePart>,
    rest: String = "",
    before: String = "",
    size: TextUnit = 13.sp,
    weight: FontWeight = FontWeight.Normal,
    color: Color = P.pal.muted.color(),
    maxLines: Int = 1,
    modifier: Modifier = Modifier,
    onOpen: () -> Unit = {},
) {
    val app = LocalApp.current
    val tv = LocalTv.current
    val pressed = TextLinkStyles(
        focusedStyle = SpanStyle(textDecoration = TextDecoration.Underline),
        hoveredStyle = SpanStyle(textDecoration = TextDecoration.Underline),
        pressedStyle = SpanStyle(textDecoration = TextDecoration.Underline),
    )
    val text = buildAnnotatedString {
        append(before)
        parts.forEach { p ->
            val to = p.to
            if (to == null || tv) append(p.text)
            else withLink(LinkAnnotation.Clickable(to.name, pressed) { onOpen(); openArtist(app, to) }) { append(p.text) }
        }
        append(rest)
    }
    ExactTaps {
        Text(text, modifier, color = color, fontSize = size, fontWeight = weight, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * Compose lets anything tappable be tapped from up to 48 dp around its middle.
 * On a name that reached over the song's title, so pressing the title opened
 * the artist. In here, only a tap on the name itself counts.
 */
@Composable
private fun ExactTaps(content: @Composable () -> Unit) {
    val usual = LocalViewConfiguration.current
    val exact = remember(usual) {
        object : ViewConfiguration by usual {
            override val minimumTouchTargetSize = DpSize.Zero
        }
    }
    CompositionLocalProvider(LocalViewConfiguration provides exact, content = content)
}

/** Answers since the app started, so going back to an artist doesn't ask again. */
private val seen = HashMap<String, ArtistProfile>()

private fun kindName(kind: String) = when (kind) {
    "single" -> "Single"
    "ep" -> "EP"
    else -> "Album"
}

/** An artist by name: their page in your library once they're there (after you save a song, say), else what's online. */
@Composable
fun NamedArtistScreen(name: String) {
    val app = LocalApp.current
    val mine = app.artistsByName[nameKey(name)]
    if (mine != null) ArtistScreen(mine.id) else ArtistOnline(name)
}

@Composable
private fun ArtistOnline(name: String) {
    val app = LocalApp.current
    // The same switches as looking for their songs: the services in Settings › Sources.
    val services = !app.inDecoy && app.api != null && app.settings.externalRequest(name) != null
    var p by remember(name) { mutableStateOf(seen[name]) }
    var merging by remember(name) { mutableStateOf(false) }
    LaunchedEffect(name, services) {
        if (!services || seen.containsKey(name)) return@LaunchedEffect
        // An older server, or Deezer is away: the page does without.
        try {
            val r = app.api!!.externalArtist(name)
            Playback.discovery?.log(r.lookups)
            seen[name] = r
            p = r
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }
    val albums = p?.albums.orEmpty()
    val songs = rememberArtistSongs(name, emptyList())
    val d = rememberDownloads()
    Page(bar = songs.pickBar(d)) {
        item {
            Hero(
                "Artist", name, null, "No songs in your library",
                { ArtistCover(null, name, picture = p?.picture) },
                buttons = {
                    FollowButton(name)
                    if (!app.inDecoy) Btn("Search") { Nav.go(Route.Search(name)) }
                    // The same as an artist in your library, under another name or from another platform.
                    if (canManage(app)) Btn("Merge artists") { merging = true }
                },
            )
            if (merging) MergeArtistsDialog(name, null) { merging = false }
        }
        if (!app.inDecoy) allSongs(name, songs, d)
        if (albums.isNotEmpty()) item(key = "albums-$name") {
            CardShelf("Albums and singles", "From Deezer. Tap one to search for it", null, albums) { x ->
                Column(Modifier.fillMaxWidth().tappable { Nav.go(Route.Search("$name ${x.title}")) }.padding(6.dp)) {
                    MediaArt(x.image, x.title)
                    Spacer(Modifier.height(8.dp))
                    T(x.title, 14.sp, FontWeight.SemiBold, maxLines = 1)
                    Muted("${kindName(x.kind)} · ${x.date.take(4)}", 12.sp, maxLines = 1)
                }
            }
        }
    }
}
