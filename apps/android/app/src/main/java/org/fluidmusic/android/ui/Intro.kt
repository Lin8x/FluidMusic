package org.fluidmusic.android.ui

import android.content.Context
import android.provider.Settings
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.LockOpen
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sin

// The first-run intro: six short animated scenes, story-style. Everything is
// drawn here, with made-up songs and no real artwork. It plays once.

private const val SCENE_MS = 6000
private const val SCENES = 12

private val PALETTES = listOf(
    listOf(0xFF5E5CE6, 0xFFFF2D55, 0xFF0A84FF), // hero
    listOf(0xFFFF2D55, 0xFFFF9F0A, 0xFFBF5AF2), // now playing
    listOf(0xFFBF5AF2, 0xFF5E5CE6, 0xFFFF2D55), // themes
    listOf(0xFFFF9F0A, 0xFFFF375F, 0xFFFFD60A), // radio
    listOf(0xFF64D2FF, 0xFFBF5AF2, 0xFF30D158), // discover
    listOf(0xFF0A84FF, 0xFF64D2FF, 0xFF30D158), // everywhere
    listOf(0xFF30D158, 0xFF64D2FF, 0xFF0A84FF), // offline
    listOf(0xFF30D158, 0xFF5E5CE6, 0xFF0A84FF), // private
    listOf(0xFF0A84FF, 0xFF5E5CE6, 0xFF64D2FF), // backups
    listOf(0xFFBF5AF2, 0xFFFF375F, 0xFFFF9F0A), // bring
    listOf(0xFFFF9F0A, 0xFF5E5CE6, 0xFF30D158), // server
    listOf(0xFF5E5CE6, 0xFF64D2FF, 0xFFFF2D55), // ready
).map { p -> p.map { Color(it) } }

private fun prefs(ctx: Context) = ctx.getSharedPreferences("fm-ui", Context.MODE_PRIVATE)
fun introSeen(ctx: Context) = prefs(ctx).getBoolean("intro-seen", false)
fun markIntroSeen(ctx: Context) = prefs(ctx).edit().putBoolean("intro-seen", true).apply()

private fun reducedMotion(ctx: Context) =
    Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

/** A steady pseudo-random number in 0..1 for animation timing. */
private fun rnd(i: Int): Float {
    val x = sin(i * 12.9898) * 43758.5453
    return (x - floor(x)).toFloat()
}

@Composable
fun Intro(onDone: () -> Unit) {
    val ctx = LocalContext.current
    val tv = LocalTv.current
    val still = remember { reducedMotion(ctx) }
    var at by remember { mutableIntStateOf(0) }
    val finish = {
        markIntroSeen(ctx)
        onDone()
    }
    val go = { i: Int -> at = i.coerceIn(0, SCENES - 1) }
    // Scenes never move on by themselves. Next on the last one finishes the intro.
    val next = { if (at == SCENES - 1) finish() else go(at + 1) }
    val focus = remember { FocusRequester() }
    val nextFocus = remember { FocusRequester() }
    // On TV the Next button holds focus, so its ring shows; elsewhere the screen does (for keys).
    LaunchedEffect(at) { runCatching { if (tv) nextFocus.requestFocus() else focus.requestFocus() } }

    Box(
        Modifier.fillMaxSize().background(Color(0xFF07070C))
            .focusRequester(focus).focusable()
            .onKeyEvent { e ->
                if (e.type != KeyEventType.KeyDown) return@onKeyEvent false
                when (e.key) {
                    Key.DirectionRight -> { next(); true }
                    Key.DirectionLeft -> { go(at - 1); true }
                    Key.Back, Key.Escape -> { finish(); true }
                    Key.DirectionCenter, Key.Enter -> { next(); true }
                    else -> false
                }
            }
            .pointerInput(at) {
                detectTapGestures(onTap = { o -> go(at + if (o.x > size.width * 0.35f) 1 else -1) })
            },
    ) {
        Liquid(PALETTES[at], still)
        Box(Modifier.fillMaxSize().background(Brush.radialGradient(listOf(Color.Transparent, Color(0xA604040A)), radius = 1600f)))
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(start = 18.dp, end = 12.dp, top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    repeat(SCENES) { i ->
                        val f = when {
                            i < at -> 1f
                            i == at -> 1f
                            else -> 0f
                        }
                        Box(Modifier.weight(1f).height(3.dp).clip(RoundedCornerShape(3.dp)).background(Color.White.copy(alpha = .22f))) {
                            Box(Modifier.fillMaxWidth(f).height(3.dp).background(Color.White))
                        }
                    }
                }
                Spacer(Modifier.width(12.dp))
                if (at < SCENES - 1) Pill("Skip", onClick = finish)
            }
            Box(Modifier.weight(1f).fillMaxWidth().padding(horizontal = if (tv) 64.dp else 22.dp), contentAlignment = Alignment.Center) {
                AnimatedContent(
                    targetState = at,
                    transitionSpec = {
                        val dir = if (targetState > initialState) 1 else -1
                        (fadeIn(tween(600)) + slideInHorizontally(tween(600, easing = FastOutSlowInEasing)) { it / 6 * dir } + scaleIn(tween(600), .96f))
                            .togetherWith(fadeOut(tween(300)) + slideOutHorizontally(tween(300)) { -it / 8 * dir })
                    },
                    label = "intro",
                ) { i ->
                    when (i) {
                        0 -> Hero()
                        1 -> NowPlayingScene()
                        2 -> ThemesScene()
                        3 -> RadioScene()
                        4 -> DiscoverScene()
                        5 -> Everywhere()
                        6 -> OfflineScene()
                        7 -> PrivateScene()
                        8 -> BackupsScene()
                        9 -> Bring()
                        10 -> ServerScene()
                        else -> Ready(finish)
                    }
                }
            }
            Box(Modifier.fillMaxWidth().padding(start = 18.dp, end = 18.dp, bottom = 18.dp, top = 8.dp)) {
                if (at > 0) NavButton("←  Back", primary = false, modifier = Modifier.align(Alignment.CenterStart)) { go(at - 1) }
                // Not on the first page, where the wider "Take the tour" button needs the room.
                if (at > 0) Text("${at + 1} / $SCENES", color = Color.White.copy(alpha = .7f), fontSize = 13.sp, modifier = Modifier.align(Alignment.Center))
                NavButton(
                    when (at) { SCENES - 1 -> "Get started  →"; 0 -> "Take the tour  →"; else -> "Next  →" },
                    primary = true, modifier = Modifier.align(Alignment.CenterEnd), focus = nextFocus, onClick = next,
                )
            }
        }
    }
}

/** The big Back and Next buttons at the bottom. On TV the focused one grows and gets a white ring. */
@Composable
private fun NavButton(text: String, primary: Boolean, modifier: Modifier = Modifier, focus: FocusRequester? = null, onClick: () -> Unit) {
    val shape = RoundedCornerShape(99.dp)
    val src = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
    val focused by src.collectIsFocusedAsState()
    val grow by animateFloatAsState(if (focused) 1.1f else 1f, spring(dampingRatio = .6f), label = "focus")
    Box(
        modifier.scale(grow)
            .then(if (focused) Modifier.border(3.dp, Color.White, shape).padding(5.dp) else Modifier.padding(5.dp))
            .widthIn(min = 104.dp).clip(shape)
            .background(if (primary) Color.White else Color.White.copy(alpha = .16f))
            .border(1.dp, if (primary) Color.White else Color.White.copy(alpha = .28f), shape)
            .then(if (focus != null) Modifier.focusRequester(focus) else Modifier)
            .clickable(interactionSource = src, indication = androidx.compose.material3.ripple(), onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 14.dp),
        contentAlignment = Alignment.Center,
    ) { Text(text, color = if (primary) Color(0xFF07070C) else Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp) }
}

@Composable
private fun Pill(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        Modifier.alpha(if (enabled) 1f else .3f).clip(RoundedCornerShape(99.dp)).background(Color.White.copy(alpha = .14f))
            .tappable(RoundedCornerShape(99.dp)) { if (enabled) onClick() }
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) { Text(text, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 15.sp) }
}

// ---------- the flowing background ----------

@Composable
private fun Liquid(palette: List<Color>, still: Boolean) {
    val c0 by animateColorAsState(palette[0], tween(1200), label = "c0")
    val c1 by animateColorAsState(palette[1], tween(1200), label = "c1")
    val c2 by animateColorAsState(palette[2], tween(1200), label = "c2")
    val t = if (still) 0f else {
        val inf = rememberInfiniteTransition(label = "liquid")
        inf.animateFloat(0f, 1000f, infiniteRepeatable(tween(1_000_000, easing = LinearEasing)), label = "t").value
    }
    val cols = listOf(c0, c1, c2)
    Canvas(Modifier.fillMaxSize()) {
        repeat(6) { i ->
            val s = .6f + i * .13f
            val p = i * 1.7f
            val x = (.5f + .34f * sin(t * .21f * s + p)) * size.width
            val y = (.5f + .3f * cos(t * .17f * s + p * 1.3f)) * size.height
            val r = (.42f + (i % 3) * .1f + .05f * sin(t * .5f + p)) * max(size.width, size.height)
            val c = cols[i % 3]
            drawCircle(Brush.radialGradient(listOf(c.copy(alpha = .45f), c.copy(alpha = 0f)), Offset(x, y), r), r, Offset(x, y))
        }
    }
}

// ---------- scenes ----------

@Composable
private fun Kicker(text: String) = Text(text.uppercase(), color = Color.White.copy(alpha = .75f), fontSize = 12.sp, fontWeight = FontWeight.Bold, letterSpacing = 2.sp)

@Composable
private fun Title(text: String, size: Int = 40, center: Boolean = false) =
    Text(text, color = Color.White, fontSize = size.sp, lineHeight = (size * 1.05).sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-1).sp, textAlign = if (center) TextAlign.Center else null)

@Composable
private fun Sub(text: String, center: Boolean = false) =
    Text(text, color = Color.White.copy(alpha = .82f), fontSize = 16.sp, lineHeight = 23.sp, textAlign = if (center) TextAlign.Center else null)

/** Visual on one side and words on the other when wide; stacked (words first) when narrow. */
@Composable
private fun Split(kicker: String, title: String, sub: String, visual: @Composable () -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val wide = maxWidth >= org.fluidmusic.android.ui.adaptive.Breakpoints.Medium
        val words = @Composable {
            Column {
                Kicker(kicker)
                Spacer(Modifier.height(8.dp))
                Title(title, if (wide) 40 else 30)
                Spacer(Modifier.height(if (wide) 10.dp else 6.dp))
                Sub(sub)
            }
        }
        if (wide) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(48.dp)) {
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { visual() }
                Box(Modifier.weight(1f)) { words() }
            }
        } else {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(20.dp)) {
                words()
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { visual() }
            }
        }
    }
}

/** Fades and lifts its content in after `delayMs`. */
@Composable
private fun Rise(delayMs: Int, content: @Composable () -> Unit) {
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        delay(delayMs.toLong())
        shown = true
    }
    val k by animateFloatAsState(if (shown) 1f else 0f, spring(dampingRatio = .7f, stiffness = Spring.StiffnessLow), label = "rise")
    Box(Modifier.graphicsLayer { alpha = k; translationY = (1 - k) * 40f }) { content() }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Hero() {
    val inf = rememberInfiniteTransition(label = "hero")
    val beat by inf.animateFloat(0f, (2 * PI).toFloat(), infiniteRepeatable(tween(1600, easing = LinearEasing)), label = "beat")
    val spin by inf.animateFloat(0f, 360f, infiniteRepeatable(tween(40_000, easing = LinearEasing)), label = "spin")
    val pulse by inf.animateFloat(1f, 1.08f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "pulse")
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(200.dp), contentAlignment = Alignment.Center) {
            Canvas(Modifier.fillMaxSize().rotate(spin)) {
                val r = size.minDimension / 2
                repeat(72) { i ->
                    val k = .25f + .75f * ((sin(beat * (1 + rnd(i) * .8f) + rnd(i + 99) * 6f) + 1f) / 2f)
                    rotate(i * 5f) {
                        val top = center.y - r * .94f
                        drawLine(Color.White.copy(alpha = .4f + .6f * k), Offset(center.x, top), Offset(center.x, top + r * .26f * k), 3.dp.toPx(), StrokeCap.Round)
                    }
                }
            }
            Box(Modifier.size(80.dp).scale(pulse).clip(CircleShape).background(Brush.radialGradient(listOf(Color.White, Color.White.copy(alpha = .15f), Color.Transparent))))
        }
        Row {
            "FluidMusic".forEachIndexed { i, ch ->
                Rise(250 + i * 60) { Text(ch.toString(), color = Color.White, fontSize = 54.sp, fontWeight = FontWeight.Black, letterSpacing = (-2).sp) }
            }
        }
        Rise(900) { Sub("Every song you own, alive on every screen.", center = true) }
        Spacer(Modifier.height(14.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("No account", "No ads", "No tracking", "Free and open source").forEachIndexed { i, c ->
                Rise(1300 + i * 120) { Chip(c) }
            }
        }
    }
}

@Composable
private fun Chip(text: String) = Text(
    text, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
    modifier = Modifier.clip(RoundedCornerShape(99.dp)).background(Color.White.copy(alpha = .12f))
        .border(1.dp, Color.White.copy(alpha = .18f), RoundedCornerShape(99.dp)).padding(horizontal = 14.dp, vertical = 7.dp),
)

@Composable
private fun Glass(modifier: Modifier = Modifier, content: @Composable () -> Unit) = Box(
    modifier.clip(RoundedCornerShape(16.dp)).background(Color.White.copy(alpha = .1f))
        .border(BorderStroke(1.dp, Color.White.copy(alpha = .16f)), RoundedCornerShape(16.dp)),
) { content() }

private val LYRICS = listOf("The city hums in silver light", "We drift along the midnight tide", "Every echo finds its way back home", "Turn it up, and let it glow")

@Composable
private fun NowPlayingScene() {
    val inf = rememberInfiniteTransition(label = "np")
    val spin by inf.animateFloat(0f, 360f, infiniteRepeatable(tween(6000, easing = LinearEasing)), label = "spin")
    val beat by inf.animateFloat(0f, (2 * PI).toFloat(), infiniteRepeatable(tween(1200, easing = LinearEasing)), label = "beat")
    val float by inf.animateFloat(0f, -10f, infiniteRepeatable(tween(3000), RepeatMode.Reverse), label = "float")
    var line by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { while (true) { delay(1400); line = (line + 1) % LYRICS.size } }
    val bar = remember { Animatable(0f) }
    LaunchedEffect(Unit) { bar.animateTo(1f, tween(SCENE_MS, easing = LinearEasing)) }
    Split("Beautiful playback", "Music that moves.", "Gapless and crossfade, live lyrics, visualisers, lossless FLAC and volume levelling. Your library, the way it should sound.") {
        Glass(Modifier.widthIn(max = 320.dp).fillMaxWidth().graphicsLayer { translationY = float.dp.toPx() }) {
            Column(Modifier.padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Canvas(Modifier.fillMaxWidth(.62f).aspectRatio(1f).rotate(spin)) {
                    val r = size.minDimension / 2
                    drawCircle(Color(0xFF15151B), r)
                    var g = r
                    while (g > r * .5f) { drawCircle(Color(0xFF24242C), g, style = Stroke(1f)); g -= 4.dp.toPx() }
                    drawCircle(Brush.sweepGradient(listOf(Color(0xFFFF2D55), Color(0xFFFF9F0A), Color(0xFFBF5AF2), Color(0xFF0A84FF), Color(0xFFFF2D55))), r * .48f)
                    drawCircle(Color(0xFF07070C), r * .06f)
                }
                Spacer(Modifier.height(12.dp))
                Text("Midnight Tide", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Text("The Paper Lanterns", color = Color.White.copy(alpha = .7f), fontSize = 14.sp)
                Box(Modifier.padding(vertical = 12.dp).fillMaxWidth().height(4.dp).clip(RoundedCornerShape(4.dp)).background(Color.White.copy(alpha = .2f))) {
                    Box(Modifier.fillMaxWidth(bar.value).height(4.dp).background(Color.White))
                }
                Canvas(Modifier.fillMaxWidth().height(40.dp)) {
                    val n = 28
                    val w = size.width / n
                    repeat(n) { i ->
                        val k = .2f + .8f * ((sin(beat * (1 + rnd(i + 3)) + rnd(i + 7) * 6f) + 1f) / 2f)
                        val h = size.height * k
                        drawRoundRect(
                            Brush.verticalGradient(listOf(Color.White, Color.White.copy(alpha = .25f))),
                            Offset(i * w + w * .2f, size.height - h), androidx.compose.ui.geometry.Size(w * .6f, h),
                            androidx.compose.ui.geometry.CornerRadius(3f),
                        )
                    }
                }
                Spacer(Modifier.height(10.dp))
                LYRICS.forEachIndexed { i, l ->
                    val on = i == line
                    val a by animateFloatAsState(if (on) 1f else if (i < line) .5f else .3f, label = "lyric")
                    val s by animateFloatAsState(if (on) 1.06f else 1f, label = "lyricS")
                    Text(l, color = Color.White.copy(alpha = a), fontWeight = FontWeight.Bold, fontSize = 14.sp, modifier = Modifier.scale(s).padding(vertical = 2.dp), textAlign = TextAlign.Center)
                }
            }
        }
    }
}

@Composable
private fun Everywhere() {
    val draw = remember { Animatable(0f) }
    LaunchedEffect(Unit) { draw.animateTo(1f, tween(1600, 200, FastOutSlowInEasing)) }
    val inf = rememberInfiniteTransition(label = "dev")
    val orb by inf.animateFloat(0f, 1f, infiniteRepeatable(tween(3200, easing = LinearEasing)), label = "orb")
    val dash by inf.animateFloat(0f, -36f, infiniteRepeatable(tween(1000, easing = LinearEasing)), label = "dash")
    Split("Everywhere", "Start here. Finish anywhere.", "Windows, Mac, Linux, Android, Android TV, iPhone and the web. Hand a song from one screen to another with Play on. No server needed: your music can live right on your device.") {
        Canvas(Modifier.fillMaxWidth().aspectRatio(520f / 300f)) {
            val k = size.width / 520f
            fun P(x: Float, y: Float) = Offset(x * k, y * k)
            val shapes = listOf(
                Path().apply { addRoundRect(androidx.compose.ui.geometry.RoundRect(20 * k, 120 * k, 90 * k, 250 * k, 12 * k, 12 * k)) },
                Path().apply { addRoundRect(androidx.compose.ui.geometry.RoundRect(160 * k, 150 * k, 330 * k, 255 * k, 8 * k, 8 * k)) },
                Path().apply { moveTo(140 * k, 262 * k); lineTo(350 * k, 262 * k); lineTo(336 * k, 274 * k); lineTo(154 * k, 274 * k); close() },
                Path().apply { addRoundRect(androidx.compose.ui.geometry.RoundRect(370 * k, 40 * k, 505 * k, 125 * k, 6 * k, 6 * k)) },
                Path().apply { moveTo(425 * k, 125 * k); lineTo(425 * k, 145 * k); moveTo(405 * k, 148 * k); lineTo(445 * k, 148 * k) },
            )
            shapes.forEachIndexed { i, s ->
                val f = ((draw.value * 1.6f) - i * .15f).coerceIn(0f, 1f)
                val pm = PathMeasure().apply { setPath(s, false) }
                val part = Path()
                pm.getSegment(0f, pm.length * f, part, true)
                drawPath(s, Color.White.copy(alpha = .06f * f))
                drawPath(part, Color.White, style = Stroke(3 * k, cap = StrokeCap.Round))
            }
            val flow = Path().apply {
                moveTo(55 * k, 185 * k)
                cubicTo(120 * k, 60 * k, 200 * k, 60 * k, 245 * k, 200 * k)
                cubicTo(290 * k, 340 * k, 400 * k, 40 * k, 437 * k, 82 * k)
            }
            if (draw.value > .8f) {
                drawPath(flow, Brush.linearGradient(listOf(Color(0xFF64D2FF), Color(0xFF30D158))), alpha = .9f,
                    style = Stroke(3 * k, pathEffect = PathEffect.dashPathEffect(floatArrayOf(8 * k, 10 * k), dash * k)))
                val pm = PathMeasure().apply { setPath(flow, false) }
                val pos = pm.getPosition(pm.length * orb)
                drawCircle(Color(0x6664D2FF), 22 * k, pos)
                drawCircle(Color.White, 9 * k, pos)
            }
        }
    }
}

private const val GLYPHS = "ABCDEF0123456789abcdef+/="
private val PLAIN = listOf("Late night drive", "Sunday coffee", "Gym mix 2026", "Songs for rain")

@Composable
private fun PrivateScene() {
    var locked by remember { mutableIntStateOf(0) }
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { while (true) { delay(60); tick++ } }
    LaunchedEffect(Unit) { delay(900); while (locked < PLAIN.size) { locked++; delay(650) } }
    val shut = locked >= PLAIN.size
    val inf = rememberInfiniteTransition(label = "lock")
    val ring by inf.animateFloat(0f, 1f, infiniteRepeatable(tween(1600)), label = "ring")
    val pop by animateFloatAsState(if (shut) 1f else .9f, spring(dampingRatio = .35f), label = "pop")
    Split("Private by design", "Yours. Only yours.", "Profiles are encrypted on your device, and sync is end-to-end encrypted with X25519 and ML-KEM-768. Your server stores it but can't read it. Lock a profile with a PIN, or keep a decoy.") {
        Column(Modifier.widthIn(max = 360.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(Modifier.size(90.dp), contentAlignment = Alignment.Center) {
                if (shut) Canvas(Modifier.fillMaxSize()) {
                    for (o in listOf(0f, .5f)) {
                        val p = (ring + o) % 1f
                        drawCircle(Color(0xFF30D158).copy(alpha = .9f * (1 - p)), size.minDimension / 2 * (.5f + p), style = Stroke(2.dp.toPx()))
                    }
                }
                Icon(if (shut) Icons.Filled.Lock else Icons.Filled.LockOpen, null, tint = Color.White, modifier = Modifier.size(54.dp).scale(pop))
            }
            PLAIN.forEachIndexed { i, p ->
                val sealed = i < locked
                val shown = if (!sealed) p else p.mapIndexed { j, c -> if (c == ' ') ' ' else GLYPHS[(rnd(i * 31 + j + tick) * GLYPHS.length).toInt()] }.joinToString("")
                val bg by animateColorAsState(if (sealed) Color(0x2430D158) else Color.White.copy(alpha = .1f), label = "bg")
                val edge by animateColorAsState(if (sealed) Color(0x7330D158) else Color.White.copy(alpha = .16f), label = "edge")
                Rise(i * 100) {
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(bg).border(1.dp, edge, RoundedCornerShape(14.dp)).padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.size(10.dp).clip(CircleShape).background(if (sealed) Color(0xFF30D158) else Color.White))
                        Spacer(Modifier.width(12.dp))
                        Text(shown, color = Color.White, fontFamily = FontFamily.Monospace, fontSize = 15.sp, maxLines = 1)
                    }
                }
            }
        }
    }
}

private val IMPORTS = listOf("Spotify" to "Sunset Boulevard Mix", "YouTube Music" to "Focus Flow", "Apple Music" to "Roadtrip ’26", "Tidal" to "Hi-fi Evenings", "Deezer" to "Throwbacks")

@Composable
private fun Bring() {
    val count = remember { Animatable(0f) }
    LaunchedEffect(Unit) { delay(600); count.animateTo(1f, tween(3200)) }
    val n = (1248 * (1 - (1 - count.value).toDouble().pow(3))).toInt()
    Split("Bring everything", "Your playlists come with you.", "Import playlists and likes from Spotify, YouTube Music, Apple Music, Tidal, Deezer or any playlist file. FluidMusic matches every song to your own music.") {
        Column(Modifier.widthIn(max = 420.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            IMPORTS.forEachIndexed { i, (svc, name) ->
                var shown by remember { mutableStateOf(false) }
                var ok by remember { mutableStateOf(false) }
                LaunchedEffect(Unit) { delay(200L + i * 350); shown = true; delay(550); ok = true }
                val x by animateFloatAsState(if (shown) 0f else -60f, spring(dampingRatio = .7f), label = "x")
                val a by animateFloatAsState(if (shown) 1f else 0f, label = "a")
                val pop by animateFloatAsState(if (ok) 1f else 0f, spring(dampingRatio = .35f), label = "ok")
                Glass(Modifier.fillMaxWidth().graphicsLayer { translationX = x.dp.toPx(); alpha = a }) {
                    Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(svc, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold,
                            modifier = Modifier.clip(RoundedCornerShape(99.dp)).background(Color.White.copy(alpha = .16f)).padding(horizontal = 10.dp, vertical = 4.dp))
                        Text("  →  ", color = Color.White.copy(alpha = .6f))
                        Text(name, color = Color.White, fontWeight = FontWeight.SemiBold, maxLines = 1, modifier = Modifier.weight(1f))
                        Box(Modifier.size(24.dp).scale(pop).clip(CircleShape).background(Color(0xFF30D158)), contentAlignment = Alignment.Center) {
                            Text("✓", color = Color.White, fontWeight = FontWeight.Black, fontSize = 13.sp)
                        }
                    }
                }
            }
            Column(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text("%,d".format(n), color = Color.White, fontSize = 44.sp, fontWeight = FontWeight.ExtraBold)
                Text("songs matched to your library", color = Color.White.copy(alpha = .85f))
            }
        }
    }
}

private val THEMES = listOf(0xFF5E5CE6, 0xFFFF2D55, 0xFF30D158, 0xFFFF9F0A, 0xFF0A84FF, 0xFFBF5AF2).map { Color(it) }
private val VISUALS = listOf("Bars", "Waves", "Orbit")

@Composable
private fun ThemesScene() {
    var k by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { while (true) { delay(1500); k++ } }
    val acc by animateColorAsState(THEMES[k % THEMES.size], tween(600), label = "acc")
    val mode = k % VISUALS.size
    val inf = rememberInfiniteTransition(label = "th")
    val t by inf.animateFloat(0f, (2 * PI).toFloat(), infiniteRepeatable(tween(1200, easing = LinearEasing)), label = "t")
    val orbit by inf.animateFloat(0f, (2 * PI).toFloat(), infiniteRepeatable(tween(3000, easing = LinearEasing)), label = "o")
    Split("Make it yours", "Your colours. Your vibe.", "Themes in any colour, light and dark, calm mode, and visualisers that dance to every song. Each profile keeps its own look.") {
        Glass(Modifier.widthIn(max = 340.dp).fillMaxWidth()) {
            Column(Modifier.padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    THEMES.forEachIndexed { i, c ->
                        val on = i == k % THEMES.size
                        val sc by animateFloatAsState(if (on) 1.3f else 1f, spring(dampingRatio = .4f), label = "sw")
                        Box(Modifier.size(26.dp).scale(sc).clip(CircleShape).background(c).then(if (on) Modifier.border(2.dp, Color.White, CircleShape) else Modifier))
                    }
                }
                Canvas(Modifier.fillMaxWidth().height(120.dp).padding(vertical = 12.dp)) {
                    val n = 24
                    when (mode) {
                        0 -> repeat(n) { i ->
                            val w = size.width / n
                            val h = size.height * (.2f + .8f * ((sin(t * (1 + rnd(i + 41)) + rnd(i + 40) * 6f) + 1f) / 2f))
                            drawRoundRect(Brush.verticalGradient(listOf(acc, Color.White.copy(alpha = .3f))), Offset(i * w + w * .2f, size.height - h),
                                androidx.compose.ui.geometry.Size(w * .6f, h), androidx.compose.ui.geometry.CornerRadius(4f))
                        }
                        1 -> repeat(n) { i ->
                            val x = (i + .5f) * size.width / n
                            val y = size.height / 2 + sin(t + i * .5f) * size.height * .35f
                            drawCircle(acc.copy(alpha = .35f), 9.dp.toPx(), Offset(x, y))
                            drawCircle(acc, 5.dp.toPx(), Offset(x, y))
                        }
                        else -> repeat(n) { i ->
                            val a = orbit + i * (2 * PI / n).toFloat()
                            val r = size.height * (.32f + .08f * sin(a * 2))
                            val p = Offset(center.x + cos(a) * r, center.y + sin(a) * r)
                            drawCircle(acc.copy(alpha = .35f), 9.dp.toPx(), p)
                            drawCircle(acc, 5.dp.toPx(), p)
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    VISUALS.forEachIndexed { i, v ->
                        Text(v, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold,
                            modifier = Modifier.clip(RoundedCornerShape(99.dp)).background(if (i == mode) acc else Color.White.copy(alpha = .1f)).padding(horizontal = 12.dp, vertical = 5.dp))
                    }
                }
                Spacer(Modifier.height(12.dp))
                listOf("Light", "Dark", "Calm mode").forEachIndexed { i, r ->
                    val on = i == k % 3
                    val x by animateFloatAsState(if (on) 16f else 0f, label = "tg")
                    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(r, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, modifier = Modifier.weight(1f))
                        Box(Modifier.size(38.dp, 22.dp).clip(RoundedCornerShape(99.dp)).background(if (on) acc else Color.White.copy(alpha = .2f)).padding(2.dp)) {
                            Box(Modifier.graphicsLayer { translationX = x.dp.toPx() }.size(18.dp).clip(CircleShape).background(Color.White))
                        }
                    }
                }
            }
        }
    }
}

private val STATIONS = listOf("Lo-fi Lighthouse", "Jazz After Dark", "Morning Coastline", "Synthwave Avenue", "Classical Hour")

@Composable
private fun RadioScene() {
    var k by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { while (true) { delay(1200); k++ } }
    val needle by animateFloatAsState(.1f + ((k * 37) % 80) / 100f, spring(dampingRatio = .55f, stiffness = Spring.StiffnessLow), label = "needle")
    val inf = rememberInfiniteTransition(label = "live")
    val live by inf.animateFloat(1f, 1.1f, infiniteRepeatable(tween(700), RepeatMode.Reverse), label = "live")
    Split("Radio and podcasts", "Thousands of stations. Every podcast.", "Tune in to free radio from around the world, follow podcasts, pick up episodes where you left off, and play them faster. All through your own server.") {
        Column(Modifier.widthIn(max = 420.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Canvas(Modifier.fillMaxWidth().height(70.dp).clip(RoundedCornerShape(16.dp)).background(Color.Black.copy(alpha = .3f))
                .border(1.dp, Color.White.copy(alpha = .16f), RoundedCornerShape(16.dp))) {
                val pad = 14.dp.toPx()
                repeat(41) { i ->
                    val x = pad + i * (size.width - 2 * pad) / 40
                    val big = i % 5 == 0
                    drawLine(Color.White.copy(alpha = if (big) 1f else .4f), Offset(x, pad), Offset(x, pad + (if (big) 26 else 14).dp.toPx()), 2.dp.toPx())
                }
                val nx = size.width * needle
                drawLine(Color(0x66FF375F), Offset(nx, 6.dp.toPx()), Offset(nx, size.height - 6.dp.toPx()), 9.dp.toPx(), StrokeCap.Round)
                drawLine(Color(0xFFFF375F), Offset(nx, 6.dp.toPx()), Offset(nx, size.height - 6.dp.toPx()), 3.dp.toPx(), StrokeCap.Round)
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("LIVE", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.ExtraBold,
                    modifier = Modifier.scale(live).clip(RoundedCornerShape(6.dp)).background(Color(0xFFFF375F)).padding(horizontal = 8.dp, vertical = 3.dp))
                Spacer(Modifier.width(10.dp))
                AnimatedContent(STATIONS[k % STATIONS.size], transitionSpec = { (fadeIn() + slideInHorizontally { it / 4 }).togetherWith(fadeOut()) }, label = "st") {
                    Text(it, color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                listOf("Tiny Science", "The Night Kitchen", "Long Walks", "Signal & Noise").forEachIndexed { i, p ->
                    val h = ((i * 70 + 200) % 360).toFloat()
                    Box(Modifier.weight(1f)) {
                        Rise(300 + i * 150) {
                            Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(14.dp))
                                .background(Brush.linearGradient(listOf(Color.hsl(h, .8f, .6f), Color.hsl((h + 50) % 360, .7f, .3f)))).padding(8.dp),
                                contentAlignment = Alignment.BottomStart) {
                                Text(p, color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold, lineHeight = 13.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}

private val FINDS = listOf("Field Recordings, 1962", "Late Night Organ Jams", "Coastal Folk Sessions", "Lost Tapes Vol. 3", "Midnight Piano Études")

@Composable
private fun DiscoverScene() {
    val inf = rememberInfiniteTransition(label = "dc")
    val tw by inf.animateFloat(0f, (2 * PI).toFloat(), infiniteRepeatable(tween(2000, easing = LinearEasing)), label = "tw")
    Split("Discover", "Find your next favourite.", "Suggestions woven into your queue from free, legal music on the Internet Archive, tuned to what you love. Turn it up, down, or off.") {
        Box(Modifier.widthIn(max = 420.dp).fillMaxWidth().height(260.dp), contentAlignment = Alignment.TopCenter) {
            Canvas(Modifier.fillMaxSize()) {
                repeat(14) { i ->
                    val k = ((sin(tw + rnd(i + 5) * 6f) + 1f) / 2f)
                    val p = Offset(rnd(i + 70) * size.width, rnd(i + 90) * size.height)
                    drawCircle(Color.White.copy(alpha = .3f * k), 8.dp.toPx() * k, p)
                    drawCircle(Color.White.copy(alpha = k), 3.dp.toPx() * k, p)
                }
            }
            FINDS.forEachIndexed { i, f ->
                var shown by remember { mutableStateOf(false) }
                LaunchedEffect(Unit) { delay(200L + i * 120); shown = true }
                val k by animateFloatAsState(if (shown) 1f else 0f, spring(dampingRatio = .6f, stiffness = Spring.StiffnessLow), label = "fan")
                val h = ((i * 57 + 180) % 360).toFloat()
                Box(Modifier.padding(top = 24.dp).graphicsLayer {
                    translationX = (i - 2) * 46.dp.toPx() * k
                    translationY = (1 - k) * 60.dp.toPx()
                    rotationZ = (i - 2) * 9f * k
                    alpha = k
                }) {
                    Glass(Modifier.width(140.dp)) {
                        Column(Modifier.padding(10.dp)) {
                            Box(Modifier.fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(10.dp))
                                .background(Brush.linearGradient(listOf(Color.hsl(h, .8f, .6f), Color.hsl((h + 80) % 360, .7f, .35f)))))
                            Spacer(Modifier.height(8.dp))
                            Text(f, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 2)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OfflineScene() {
    val inf = rememberInfiniteTransition(label = "of")
    val fly by inf.animateFloat(0f, 1f, infiniteRepeatable(tween(1500), RepeatMode.Reverse), label = "fly")
    Split("Offline", "No signal? No problem.", "Download albums and playlists in full quality and they play anywhere: on a plane, underground, or off the grid. Your library opens offline too.") {
        Column(Modifier.widthIn(max = 380.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(Modifier.clip(RoundedCornerShape(99.dp)).background(Color.White.copy(alpha = .14f)).padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("✈", color = Color.White, fontSize = 16.sp, modifier = Modifier.graphicsLayer { translationX = fly * 4f; translationY = -fly * 4f; rotationZ = -8f * fly })
                Spacer(Modifier.width(8.dp))
                Text("Offline", color = Color.White, fontWeight = FontWeight.ExtraBold)
            }
            listOf("Midnight Tide", "Paper Planes", "Northern Lights", "Golden Hour").forEachIndexed { i, t ->
                val ring = remember { Animatable(0f) }
                LaunchedEffect(Unit) { delay(500L + i * 450); ring.animateTo(1f, tween(1100, easing = FastOutSlowInEasing)) }
                Rise(150 + i * 120) {
                    Glass(Modifier.fillMaxWidth()) {
                        Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Canvas(Modifier.size(30.dp)) {
                                drawCircle(Color.White.copy(alpha = .2f), size.minDimension / 2 - 2.dp.toPx(), style = Stroke(4.dp.toPx()))
                                drawArc(Color(0xFF30D158), -90f, 360f * ring.value, false, Offset(2.dp.toPx(), 2.dp.toPx()),
                                    androidx.compose.ui.geometry.Size(size.width - 4.dp.toPx(), size.height - 4.dp.toPx()), style = Stroke(4.dp.toPx(), cap = StrokeCap.Round))
                            }
                            Spacer(Modifier.width(12.dp))
                            Text(t, color = Color.White, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                            Text("Downloaded", color = Color(0xFF30D158), fontSize = 12.sp, fontWeight = FontWeight.Bold, modifier = Modifier.alpha(if (ring.value >= 1f) 1f else 0f))
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BackupsScene() {
    val line = remember { Animatable(0f) }
    LaunchedEffect(Unit) { line.animateTo(1f, tween(1000)) }
    Split("Backups", "Never lose a playlist.", "Automatic, encrypted backups on a schedule, kept daily, weekly and monthly. Save them to a folder, S3, WebDAV, SFTP or a file, and restore in one tap.") {
        Column(Modifier.widthIn(max = 380.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Box {
                Box(Modifier.padding(start = 6.dp, top = 12.dp).width(2.dp).height(220.dp).graphicsLayer { scaleY = line.value; transformOrigin = androidx.compose.ui.graphics.TransformOrigin(.5f, 0f) }
                    .background(Brush.verticalGradient(listOf(Color(0xFF64D2FF), Color.White.copy(alpha = .1f)))))
                Column(Modifier.padding(start = 22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    listOf("Today, 03:00", "Yesterday", "Last week", "Last month").forEachIndexed { i, d ->
                        Rise(200 + i * 200) {
                            Glass(Modifier.fillMaxWidth()) {
                                Row(Modifier.padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Text(d, color = Color.White, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                                    Text("Encrypted", color = Color(0xFF7FF0A0), fontSize = 11.sp, fontWeight = FontWeight.ExtraBold,
                                        modifier = Modifier.clip(RoundedCornerShape(99.dp)).background(Color(0x3330D158)).padding(horizontal = 8.dp, vertical = 3.dp))
                                }
                            }
                        }
                    }
                }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf("Folder", "S3", "WebDAV", "SFTP", "File").forEachIndexed { i, t -> Rise(1100 + i * 100) { Chip(t) } }
            }
        }
    }
}

@Composable
private fun ServerScene() {
    var n by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { while (true) { delay(900); n++ } }
    Split("Your own server, if you want one", "Share it with everyone at home.", "Run the FluidMusic server on a NAS, a Raspberry Pi or any computer. Separate people and profiles, tag editing, artwork, live updates and backups. Optional, never required.") {
        Column(Modifier.widthIn(max = 440.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color.Black.copy(alpha = .45f))
                .border(1.dp, Color.White.copy(alpha = .14f), RoundedCornerShape(14.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { repeat(3) { Box(Modifier.size(10.dp).clip(CircleShape).background(Color.White.copy(alpha = .3f))) } }
                Spacer(Modifier.height(4.dp))
                Typed("$ docker compose up -d", 200, Color.White)
                Typed("✓ fluidmusic is running", 900, Color(0xFF7FF0A0))
                Typed("✓ 12,480 songs · 3 people · 5 devices", 1400, Color.White)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                listOf("Listening now" to "${2 + n % 3}", "Auto-updates" to "On", "Your data" to "Yours").forEachIndexed { i, (k, v) ->
                    Box(Modifier.weight(1f)) {
                        Rise(1800 + i * 150) {
                            Glass(Modifier.fillMaxWidth()) {
                                Column(Modifier.padding(12.dp)) {
                                    Text(k, color = Color.White.copy(alpha = .7f), fontSize = 11.sp)
                                    Text(v, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** A terminal line that types itself out. */
@Composable
private fun Typed(text: String, delayMs: Int, color: Color) {
    var shown by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        delay(delayMs.toLong())
        while (shown < text.length) { shown++; delay(22) }
    }
    Text(text.take(shown), color = color, fontFamily = FontFamily.Monospace, fontSize = 13.sp, maxLines = 1)
}

@Composable
private fun Ready(onDone: () -> Unit) {
    val inf = rememberInfiniteTransition(label = "ready")
    val orbit by inf.animateFloat(0f, 360f, infiniteRepeatable(tween(50_000, easing = LinearEasing)), label = "orbit")
    val glow by inf.animateFloat(1f, 1.06f, infiniteRepeatable(tween(1100), RepeatMode.Reverse), label = "glow")
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { delay(300); runCatching { focus.requestFocus() } }
    BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val radius = minOf(maxWidth, maxHeight) * .44f
        listOf("Lyrics", "Radio", "Podcasts", "Videos", "Offline", "Backups", "Play on", "Visualisers").forEachIndexed { i, f ->
            val a = Math.toRadians((orbit + i * 45).toDouble())
            Box(Modifier.graphicsLayer {
                translationX = (cos(a) * radius.toPx()).toFloat()
                translationY = (sin(a) * radius.toPx()).toFloat()
                alpha = .8f
            }) { Chip(f) }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Rise(0) { Title("Let’s make it yours.", 46, center = true) }
            Spacer(Modifier.height(10.dp))
            Rise(150) { Sub("Set up a profile in under a minute.", center = true) }
            Spacer(Modifier.height(22.dp))
            Rise(300) {
                Box(
                    Modifier.scale(glow).focusRequester(focus).clip(RoundedCornerShape(99.dp)).background(Color.White)
                        .tappable(RoundedCornerShape(99.dp), onDone).padding(horizontal = 40.dp, vertical = 16.dp),
                ) { Text("Get started", color = Color(0xFF07070C), fontWeight = FontWeight.ExtraBold, fontSize = 18.sp) }
            }
        }
    }
}
