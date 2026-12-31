package org.fluidmusic.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleStartEffect
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.Backups
import org.fluidmusic.android.data.CoverVersions
import org.fluidmusic.android.data.Sync
import org.fluidmusic.android.data.palette
import org.fluidmusic.android.playback.Playback

@Composable
fun Root(app: AppState, tv: Boolean, sync: Sync, backups: Backups) {
    val s = app.settings
    // TV stays dark, like Android TV itself (as in the mockup).
    val light = !tv && (s.appear == "Light" || (s.appear == "Match system" && !isSystemInDarkTheme()))
    val pal = palette(s.theme, s.themeCustom, light)
    val m3 = if (light) lightColorScheme(primary = pal.accent.color(), background = pal.bg.color(), surface = pal.side.color(), onSurface = pal.ink.color())
    else darkColorScheme(primary = pal.accent.color(), background = pal.bg.color(), surface = pal.side.color(), onSurface = pal.ink.color())
    MaterialTheme(colorScheme = m3) {
        CompositionLocalProvider(LocalPalette provides pal, LocalApp provides app, LocalTv provides tv) {
            Box(Modifier.fillMaxSize().background(pal.bg.color())) {
                Gate(app, sync, backups)
                app.toast?.let { msg ->
                    Box(
                        Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 96.dp)
                            .background(pal.ink.color(), RoundedCornerShape(10.dp)).padding(horizontal = 16.dp, vertical = 10.dp),
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            T(msg, 13.sp, FontWeight.SemiBold, pal.bg.color(), modifier = Modifier.weight(1f, fill = false))
                            if (app.toastUndo != null) {
                                Box(Modifier.padding(start = 6.dp).tappable(RoundedCornerShape(7.dp)) { app.undoFromToast() }.padding(horizontal = 10.dp, vertical = 8.dp)) {
                                    T("Undo", 13.sp, FontWeight.ExtraBold, pal.bg.color())
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Gate(app: AppState, sync: Sync, backups: Backups) {
    var adding by remember { mutableStateOf(false) }
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var intro by remember { mutableStateOf(!introSeen(ctx)) }
    remember(ctx) { FolderStep.load(ctx) }
    LaunchedEffect(app.profiles.size, app.active, adding) { if (!adding) app.autoOpen() }
    LifecycleStartEffect(app) {
        app.cameBack()
        onStopOrDispose { app.left() }
    }
    LaunchedEffect(app.active?.id) { if (app.active != null) adding = false }
    // Decoy mode (real or preview) only keeps decoy songs in the queue.
    LaunchedEffect(app.inDecoy, app.viewData.show, app.serverKey) {
        if (app.inDecoy) Playback.restrictTo { app.albumVisible(it.album_id) }
    }
    // Changed song details (and covers) show in Now playing and the queue too.
    LaunchedEffect(app.tracks, CoverVersions.changes) { Playback.refreshDetails(app.tracks) }
    // Even out volume, gapless, crossfade and podcast speed follow the open profile.
    LaunchedEffect(app.settings.normalize, app.settings.gapless, app.settings.crossfade, app.settings.podcastSpeed) { Playback.applySettings() }
    when {
        app.profiles.isEmpty() && intro -> Intro { intro = false }
        app.profiles.isEmpty() -> Setup(first = true, sync = sync, onCancel = null)
        adding -> Setup(first = false, sync = sync) { adding = false }
        app.unlocking != null -> LockScreen(app.unlocking!!)
        app.active == null -> if (app.profiles.size == 1) Box(Modifier) else Picker { adding = true }
        FolderStep.pending -> FolderSetup()
        app.conn == null -> Connect()
        else -> Shell(sync, backups)
    }
}
