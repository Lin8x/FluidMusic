package org.fluidmusic.android.ui

import org.fluidmusic.android.data.FILE_KINDS
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.Palette
import org.fluidmusic.android.data.ProfileRecord
import org.fluidmusic.android.data.Track
import org.fluidmusic.android.data.formatFormat
import org.fluidmusic.android.data.formatTime
import org.fluidmusic.android.playback.Playback

val LocalPalette = staticCompositionLocalOf<Palette> { error("no palette") }
val LocalApp = staticCompositionLocalOf<AppState> { error("no app state") }
val LocalTv = staticCompositionLocalOf { false }

fun String.color(): Color = Color(0xFF000000 or this.removePrefix("#").toLong(16))

object P {
    val pal @Composable get() = LocalPalette.current
}

@Composable
fun ProvidePalette(p: Palette, content: @Composable () -> Unit) = CompositionLocalProvider(LocalPalette provides p, content = content)

@Composable
fun T(
    text: String,
    size: TextUnit = 14.sp,
    weight: FontWeight = FontWeight.Normal,
    color: Color = P.pal.ink.color(),
    modifier: Modifier = Modifier,
    maxLines: Int = Int.MAX_VALUE,
    align: TextAlign? = null,
) = Text(text, modifier, color = color, fontSize = size, fontWeight = weight, maxLines = maxLines, overflow = TextOverflow.Ellipsis, textAlign = align)

@Composable
fun Muted(text: String, size: TextUnit = 13.sp, modifier: Modifier = Modifier, maxLines: Int = Int.MAX_VALUE, align: TextAlign? = null) =
    T(text, size, color = P.pal.muted.color(), modifier = modifier, maxLines = maxLines, align = align)

/** Focusable, clickable modifier with a visible focus ring (works with D-pad on TV). */
@Composable
fun Modifier.tappable(shape: androidx.compose.ui.graphics.Shape = RoundedCornerShape(10.dp), onClick: () -> Unit): Modifier {
    val src = remember { MutableInteractionSource() }
    val focused by src.collectIsFocusedAsState()
    val ring = if (focused) Modifier.border(BorderStroke(3.dp, P.pal.ink.color()), shape) else Modifier
    return this.then(ring).clip(shape).clickable(interactionSource = src, indication = androidx.compose.material3.ripple(), onClick = onClick)
}

@Composable
fun Cover(trackId: Long?, seed: String, size: androidx.compose.ui.unit.Dp? = null, radius: androidx.compose.ui.unit.Dp = 6.dp, round: Boolean = false) {
    val app = LocalApp.current
    val shape = if (round) CircleShape else RoundedCornerShape(radius)
    val h = (seed.hashCode() and 0x7fffffff) % 360
    val grad = Brush.linearGradient(listOf(Color.hsl(h.toFloat(), .45f, .42f), Color.hsl(((h + 40) % 360).toFloat(), .5f, .22f)))
    val mod = (if (size != null) Modifier.size(size) else Modifier.fillMaxWidth().aspectRatio(1f)).clip(shape).background(grad)
    Box(mod, contentAlignment = Alignment.Center) {
        T(seed.trim().take(1).uppercase(), 22.sp, FontWeight.ExtraBold, Color.White.copy(alpha = .85f))
        val api = app.api
        if (api != null && trackId != null) {
            AsyncImage(model = api.coverUrl(trackId), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
        }
    }
}

/** Cover for any track, including songs suggested by discovery. */
@Composable
fun TrackCover(t: Track, size: androidx.compose.ui.unit.Dp? = null, radius: androidx.compose.ui.unit.Dp = 4.dp) {
    if (t.isLibrary) return Cover(t.id, t.album ?: t.displayTitle, size, radius)
    val app = LocalApp.current
    val shape = RoundedCornerShape(radius)
    val mod = (if (size != null) Modifier.size(size) else Modifier.fillMaxWidth().aspectRatio(1f)).clip(shape).background(P.pal.ctl.color())
    Box(mod, contentAlignment = Alignment.Center) {
        T(t.displayTitle.take(1).uppercase(), 18.sp, FontWeight.Bold, P.pal.ink2.color())
        app.api?.coverFor(t)?.let { AsyncImage(model = it, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize()) }
    }
}

@Composable
fun Avatar(p: ProfileRecord?, size: androidx.compose.ui.unit.Dp = 44.dp, name: String = p?.name ?: "?", color: String = p?.color ?: "#5E5CE6", photo: String? = p?.photo) {
    Box(Modifier.size(size).clip(CircleShape).background(color.color()), contentAlignment = Alignment.Center) {
        if (photo != null && photo.startsWith("data:image")) {
            val bytes = remember(photo) { runCatching { android.util.Base64.decode(photo.substringAfter(","), 0) }.getOrNull() }
            if (bytes != null) AsyncImage(model = bytes, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
        } else {
            T(name.trim().take(1).uppercase().ifEmpty { "?" }, (size.value * .42f).sp, FontWeight.Bold, Color.White)
        }
    }
}

@Composable
fun Btn(text: String, primary: Boolean = false, danger: Boolean = false, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val pal = P.pal
    val bg = if (primary) pal.accent.color() else pal.ctl.color()
    val fg = when {
        primary -> Color.White
        danger -> Color(0xFFFF6961)
        else -> pal.ink.color()
    }
    Box(
        modifier.height(if (LocalTv.current) 48.dp else 42.dp).alpha(if (enabled) 1f else .4f)
            .tappable(RoundedCornerShape(21.dp)) { if (enabled) onClick() }.background(bg).padding(horizontal = 18.dp),
        contentAlignment = Alignment.Center,
    ) { T(text, 14.sp, FontWeight.Bold, fg, maxLines = 1) }
}

@Composable
fun Seg(options: List<String>, value: String, onPick: (String) -> Unit) {
    val pal = P.pal
    Row(Modifier.clip(RoundedCornerShape(9.dp)).background(pal.ctl.color()).padding(3.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        options.forEach { o ->
            val on = o == value
            Box(
                Modifier.tappable(RoundedCornerShape(7.dp)) { onPick(o) }.background(if (on) pal.accent.color() else Color.Transparent)
                    .padding(horizontal = 12.dp, vertical = 7.dp),
            ) { T(o, 13.sp, FontWeight.SemiBold, if (on) Color.White else pal.ink2.color()) }
        }
    }
}

@Composable
fun Toggle(on: Boolean, label: String, onFlip: () -> Unit) {
    val pal = P.pal
    Box(
        Modifier.width(48.dp).height(28.dp).semantics { contentDescription = label }.tappable(RoundedCornerShape(14.dp), onFlip)
            .background(if (on) Color(0xFF30D158) else pal.line2.color()).padding(3.dp),
        contentAlignment = if (on) Alignment.CenterEnd else Alignment.CenterStart,
    ) { Box(Modifier.size(22.dp).clip(CircleShape).background(Color.White)) }
}

/** Plain text field in the app's style. On TV, use [TvTextField] instead. */
@Composable
fun Field(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    password: Boolean = false,
    digits: Boolean = false,
    center: Boolean = false,
    big: Boolean = false,
    onDone: (() -> Unit)? = null,
) {
    val pal = P.pal
    BasicTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        textStyle = TextStyle(color = pal.ink.color(), fontSize = if (big) 20.sp else 16.sp, textAlign = if (center) TextAlign.Center else TextAlign.Start, letterSpacing = 0.sp),
        cursorBrush = SolidColor(pal.accent.color()),
        visualTransformation = if (password) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
        keyboardOptions = KeyboardOptions(
            keyboardType = when {
                digits -> KeyboardType.NumberPassword
                password -> KeyboardType.Password
                else -> KeyboardType.Text
            },
            imeAction = ImeAction.Done,
        ),
        keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
        modifier = modifier.fillMaxWidth().height(if (big) 54.dp else 46.dp).clip(RoundedCornerShape(12.dp)).background(pal.ctl.color())
            .border(1.dp, pal.line2.color(), RoundedCornerShape(12.dp)).padding(horizontal = 16.dp),
        decorationBox = { inner ->
            Box(Modifier.fillMaxWidth(), contentAlignment = if (center) Alignment.Center else Alignment.CenterStart) {
                if (value.isEmpty()) Muted(placeholder, if (big) 17.sp else 15.sp)
                inner()
            }
        },
    )
}

const val PIN_MAX = 12
const val PASSWORD_MAX = 64

/** PIN or password entry with the n / max counter (no digit-range hints). */
@Composable
fun SecretField(kind: String, value: String, onChange: (String) -> Unit, label: String = if (kind == "pin") "PIN" else "Password", onDone: (() -> Unit)? = null) {
    val max = if (kind == "pin") PIN_MAX else PASSWORD_MAX
    Column(Modifier.width(320.dp)) {
        if (LocalTv.current) {
            TvTextField(value, { v -> onChange(clean(kind, v, max)) }, label, password = true, digits = kind == "pin", onDone = onDone)
        } else {
            Field(value, { v -> onChange(clean(kind, v, max)) }, label, password = true, digits = kind == "pin", center = true, big = true, onDone = onDone)
        }
        Muted("${value.codePointCount(0, value.length)} / $max", 12.sp, Modifier.align(Alignment.End).padding(top = 4.dp))
    }
}

private fun clean(kind: String, v: String, max: Int): String {
    val s = if (kind == "pin") v.filter { it.isDigit() && it in '0'..'9' } else v
    var out = ""
    var n = 0
    var i = 0
    while (i < s.length && n < max) {
        val cp = s.codePointAt(i)
        out += String(Character.toChars(cp))
        i += Character.charCount(cp)
        n++
    }
    return out
}

@Composable
fun KindSeg(kind: String, onPick: (String) -> Unit) =
    Seg(listOf("PIN", "Password"), if (kind == "pin") "PIN" else "Password") { onPick(if (it == "PIN") "pin" else "password") }

fun ruleText(code: String) = when (code) {
    "password_length" -> "Use at least 8 characters"
    "pin_digits" -> "A PIN uses numbers only"
    "pin_length" -> "Type a PIN first"
    else -> "That can't be used"
}

@Composable
fun LikeButton(t: Track) {
    val app = LocalApp.current
    if (app.active?.preview == true || !t.isLibrary) return
    val liked = app.isLiked(t)
    IconButton(onClick = { app.toggleLike(t) }) {
        Icon(
            if (liked) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder,
            contentDescription = if (liked) "Remove ${t.displayTitle} from Liked songs" else "Like ${t.displayTitle}",
            tint = if (liked) Color(0xFFFF4D6D) else P.pal.muted.color(),
        )
    }
}

@Composable
fun TrackRow(list: List<Track>, i: Int, numbered: Boolean = false, onRemove: (() -> Unit)? = null) {
    val app = LocalApp.current
    val t = list[i]
    val cur = Playback.current?.id == t.id
    var menu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().tappable { Playback.playTracks(list, i) }.padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (numbered) {
            Box(Modifier.width(32.dp), contentAlignment = Alignment.Center) {
                if (cur && Playback.playing) Icon(Icons.Filled.PlayArrow, null, tint = P.pal.accentInk.color())
                else Muted("${t.track_no ?: (i + 1)}")
            }
        } else {
            TrackCover(t, 44.dp)
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(t.displayTitle, 15.sp, FontWeight.SemiBold, if (cur) P.pal.accentInk.color() else P.pal.ink.color(), maxLines = 1)
            Muted("${t.displayArtist} · ${t.external?.let { "${it.source} · ${it.license}" } ?: formatFormat(t)}", maxLines = 1)
        }
        Muted(formatTime(t.duration_ms / 1000))
        LikeButton(t)
        Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.Filled.MoreVert, "More for ${t.displayTitle}", tint = P.pal.muted.color()) }
            DropdownMenu(menu, { menu = false }) {
                val d = Playback.discovery
                if (t.external != null && d != null && d.canSave) {
                    DropdownMenuItem({ Text(if (t.external.id in d.saved) "Saved to your library" else "Download to your library") }, { menu = false; d.save(t) })
                }
                if (app.active?.preview != true && t.isLibrary) {
                    FILE_KINDS.forEach { (k, label) ->
                        DropdownMenuItem({ Text((if (app.kindOf(t) == k) "✓ " else "") + if (k == "song") "What is this? Song" else label) }, {
                            menu = false
                            app.setKind(t, k)
                            app.showToast(if (k == "song") "${t.displayTitle} is a song again" else "${t.displayTitle} is now a ${label.lowercase()}, so it's left out of your music")
                        })
                    }
                }
                DropdownMenuItem({ Text("Song info") }, { menu = false; Nav.go(Route.SongInfo(t.id)) })
                DropdownMenuItem({ Text("Play next") }, { menu = false; Playback.playNext(t) })
                DropdownMenuItem({ Text("Add to queue") }, { menu = false; Playback.addToQueue(t) })
                DropdownMenuItem({ Text("Mix from this song") }, {
                    menu = false
                    if (d != null) app.scope.launch { Playback.playTracks(d.songMix(t)); app.showToast("Playing a mix from ${t.displayTitle}") }
                })
                if (app.active?.preview != true && t.external == null) {
                    app.viewData.playlists.forEach { p ->
                        DropdownMenuItem({ Text("Add to ${p.name}") }, { menu = false; app.addToPlaylist(p.id, listOf(t)); app.showToast("Added to ${p.name}") })
                    }
                    DropdownMenuItem({ Text("New playlist with this song") }, { menu = false; app.createPlaylist("New playlist", listOf(t)) })
                }
                if (onRemove != null) DropdownMenuItem({ Text("Remove from this playlist") }, { menu = false; onRemove() })
                t.album_id?.let { id -> DropdownMenuItem({ Text("Go to album") }, { menu = false; Nav.go(Route.Album(id)) }) }
                t.artist_id?.let { id -> DropdownMenuItem({ Text("Go to artist") }, { menu = false; Nav.go(Route.Artist(id)) }) }
                if (t.isLibrary && canManage(app)) {
                    DropdownMenuItem({ Text("Edit details and tags") }, { menu = false; Nav.go(Route.EditSong(t.id)) })
                    DropdownMenuItem({ Text("Hide from library") }, {
                        menu = false
                        app.scope.launch {
                            try {
                                app.api!!.hide(t.id)
                                app.refreshLibrary()
                                app.showToast("Hid ${t.displayTitle}. Bring it back in Settings › Music folders.")
                            } catch (e: Exception) {
                                app.showToast(e.message ?: "Couldn't hide it")
                            }
                        }
                    })
                }
            }
        }
    }
}

@Composable
fun AlbumCard(a: org.fluidmusic.android.data.Album, width: androidx.compose.ui.unit.Dp) {
    Column(Modifier.width(width).tappable { Nav.go(Route.Album(a.id)) }.padding(6.dp)) {
        Cover(a.cover_track_id, a.title, radius = 8.dp)
        Spacer(Modifier.height(8.dp))
        T(a.title, 14.sp, FontWeight.SemiBold, maxLines = 1)
        Muted("${a.album_artist ?: "Unknown artist"}${a.year?.let { " · $it" } ?: ""}", maxLines = 1)
    }
}

@Composable
fun Section(title: String, sub: String? = null, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 24.dp)) {
        Row(verticalAlignment = Alignment.Bottom) {
            T(title, 20.sp, FontWeight.Bold, modifier = Modifier.weight(1f))
            if (sub != null) Muted(sub)
        }
        Spacer(Modifier.height(12.dp))
        content()
    }
}
