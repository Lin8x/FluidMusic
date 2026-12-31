package org.fluidmusic.android.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.R
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.PROFILE_COLORS
import org.fluidmusic.android.data.Sync

// First start: one screen with one big button. Pressing it always ends in the
// app, playing the music on this device, with nothing to choose or type.
// Android's one question (songs) may be answered either way: Home says what to
// do after a "Don't allow". The profile is called "Me" until someone names it;
// its name, photo, PIN and the music folders are in Settings.

/** Opens the app for someone new, without asking anything. */
private fun startAsMe(app: AppState) = app.createProfile(app.str(R.string.start_me), PROFILE_COLORS[0], null, null, null)

/** What to call the person on Home: nothing until they choose a name. */
fun greetedName(name: String?, unnamed: String): String = if (name == null || name == unnamed) "" else ", $name"

/** The one button that stands out on its screen. */
@Composable
fun BigButton(text: String, modifier: Modifier = Modifier, light: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        modifier.widthIn(min = 260.dp).heightIn(min = 60.dp)
            .tappable(RoundedCornerShape(30.dp)) { if (enabled) onClick() }
            .background(if (light) Color.White else P.pal.accent.color()).padding(horizontal = 32.dp, vertical = 16.dp),
        contentAlignment = Alignment.Center,
    ) { T(text, 18.sp, FontWeight.Bold, if (light) Color(0xFF07070C) else Color.White, align = TextAlign.Center) }
}

/** A quiet way out, under the button. */
@Composable
fun QuietLink(text: String, color: Color = P.pal.accentInk.color(), onClick: () -> Unit) {
    Box(Modifier.heightIn(min = 48.dp).tappable { onClick() }.padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
        T(text, 15.sp, FontWeight.SemiBold, color, align = TextAlign.Center)
    }
}

@Composable
fun Welcome(sync: Sync) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var step by rememberSaveable { mutableStateOf("welcome") }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val open: () -> Unit = {
        busy = true
        failed = false
        scope.launch {
            try {
                if (app.conn == null) app.useThisDevice()
                startAsMe(app)
            } catch (_: Exception) {
                failed = true
            } finally {
                busy = false
            }
        }
    }
    // Yes or no, the app opens.
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { open() }
    // Connected to a server: that's all it needs.
    LaunchedEffect(step, app.conn) { if (step == "server" && app.conn != null) startAsMe(app) }

    when (step) {
        "device" -> LinkFromDevice(sync) { step = "have" }
        "server" -> Connect(server = true) { step = "have" }
        "have" -> {
            BackHandler { step = "welcome" }
            SetupBackdrop {
                T(stringResource(R.string.start_where), 26.sp, FontWeight.ExtraBold, align = TextAlign.Center)
                Spacer(Modifier.height(6.dp))
                Choice(stringResource(R.string.start_device), stringResource(R.string.start_deviceSub), main = true) { step = "device" }
                Choice(stringResource(R.string.start_server), stringResource(R.string.start_serverSub), main = false) { step = "server" }
                QuietLink(stringResource(R.string.link_back)) { step = "welcome" }
            }
        }
        else -> {
            val focus = remember { FocusRequester() }
            LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
            Box(Modifier.fillMaxSize().background(Color(0xFF07070C)), contentAlignment = Alignment.Center) {
                Liquid(HERO_COLORS, remember { reducedMotion(ctx) })
                Column(
                    Modifier.safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Ring(if (LocalTv.current) 130.dp else 190.dp)
                    T("FluidMusic", 50.sp, FontWeight.Black, Color.White, align = TextAlign.Center)
                    T(stringResource(R.string.start_tag), 17.sp, color = Color.White, align = TextAlign.Center)
                    Spacer(Modifier.height(24.dp))
                    BigButton(stringResource(if (busy) R.string.start_opening else R.string.start_go), Modifier.focusRequester(focus), light = true, enabled = !busy) {
                        if (hasMusicPermission(ctx)) open() else ask.launch(songPermission())
                    }
                    if (failed) T(stringResource(R.string.start_failed), 15.sp, FontWeight.SemiBold, Color.White, align = TextAlign.Center, modifier = Modifier.padding(top = 10.dp))
                    Spacer(Modifier.height(6.dp))
                    QuietLink(stringResource(R.string.start_have), Color.White) { if (!busy) step = "have" }
                }
            }
        }
    }
}

@Composable
private fun Choice(title: String, sub: String, main: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().tappable(shape, onClick).background(if (main) P.pal.accent.color() else P.pal.ctl.color(), shape).padding(horizontal = 18.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        T(title, 17.sp, FontWeight.Bold, if (main) Color.White else P.pal.ink.color())
        T(sub, 14.sp, color = if (main) Color.White else P.pal.ink2.color())
    }
}
