package org.fluidmusic.android.ui

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bluetooth
import androidx.compose.material.icons.filled.Cast
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.Headphones
import androidx.compose.material.icons.filled.PhoneAndroid
import androidx.compose.material.icons.filled.PhoneInTalk
import androidx.compose.material.icons.filled.Speaker
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import org.fluidmusic.android.R
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.fluidmusic.android.FluidApp
import org.fluidmusic.android.data.nameParts
import org.fluidmusic.android.data.Discovery
import org.fluidmusic.android.data.Output
import org.fluidmusic.android.data.OutputKind
import org.fluidmusic.android.data.Remote
import org.fluidmusic.android.playback.AudioOutputs
import org.fluidmusic.android.playback.Playback
import java.text.DateFormat
import java.util.Date

@Composable
fun discovery(): Discovery = (LocalContext.current.applicationContext as FluidApp).discovery

@Composable
fun remote(): Remote = (LocalContext.current.applicationContext as FluidApp).remote

/** "Made for you" and "New to you" on Home. */
@Composable
fun DiscoverySections() {
    val app = LocalApp.current
    val d = discovery()
    LaunchedEffect(d.homeAllowed, app.libraryLoaded) { d.load() }
    val mixes = remember(app.visibleTracks, d.suggestions, d.homeAllowed) { d.mixes() }
    if (mixes.isNotEmpty()) {
        Section("Made for you", if (d.homeAllowed) "With a few songs you don't have yet" else null) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                mixes.forEach { m ->
                    Column(Modifier.width(if (LocalTv.current) 200.dp else 160.dp).tappable { Playback.playTracks(m.tracks) }.padding(6.dp)) {
                        Box {
                            Row {
                                m.tracks.take(2).forEach { t -> Box(Modifier.weight(1f)) { TrackCover(t, radius = 0.dp) } }
                            }
                            if (m.newToYou > 0) {
                                Box(Modifier.padding(6.dp).background(Color.Black.copy(alpha = .55f), RoundedCornerShape(6.dp)).padding(horizontal = 6.dp, vertical = 2.dp)) {
                                    T("${m.newToYou} new to you", 11.sp, FontWeight.SemiBold, Color.White)
                                }
                            }
                        }
                        Spacer(Modifier.height(6.dp))
                        T(m.name, 15.sp, FontWeight.ExtraBold, maxLines = 1)
                        Muted(m.sub, 12.sp, maxLines = 1)
                    }
                }
            }
        }
    }
    if (d.homeAllowed && d.suggestions.isNotEmpty()) {
        val list = d.suggestions.map { it.toTrack() }
        Section("${java.text.DateFormatSymbols.getInstance().weekdays[java.util.Calendar.getInstance().get(java.util.Calendar.DAY_OF_WEEK)]} drops picked for you", "Free and Creative Commons songs, through your server") {
            Column {
                list.take(6).forEachIndexed { i, t ->
                    Row(Modifier.fillMaxWidth().tappable { Playback.playTracks(list, i) }.padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        TrackCover(t, 48.dp)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            T(t.displayTitle, 15.sp, FontWeight.SemiBold, maxLines = 1)
                            ArtistLine(t.nameParts(LocalApp.current.knownArtists), " · ${t.external!!.source} · ${t.external.license}", size = 12.sp)
                            Muted(t.external.because, 12.sp, maxLines = 1)
                        }
                    }
                }
            }
        }
    }
}

/** The Play on sheet: this device's outputs and other FluidMusic devices. */
@Composable
fun PlayOnDialog(onClose: () -> Unit) {
    val ctx = LocalContext.current
    val app = LocalApp.current
    val r = remote()
    LaunchedEffect(Unit) {
        AudioOutputs.update()
        while (true) {
            r.refreshOthers()
            delay(8000)
        }
    }
    AlertDialog(
        onDismissRequest = onClose,
        confirmButton = { TextButton(onClick = onClose) { Text("Done") } },
        title = { Text("Play on") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Muted("THIS DEVICE", 11.sp)
                AudioOutputs.all.forEach { o ->
                    val name = outputName(o)
                    OutputRow(outputIcon(o.kind), name, outputSub(o.kind), on = r.target == null && o == AudioOutputs.current) {
                        r.select(null)
                        AudioOutputs.pick(o) { app.showToast("This device doesn't let music play on: $name") }
                    }
                }
                OutputRow(Icons.Filled.Cast, "More outputs", "Cast, and other devices Android can play on") {
                    r.select(null)
                    Playback.openOutputSwitcher(ctx)
                }
                OutputRow(Icons.Filled.Bluetooth, "Connect a Bluetooth device", "Opens Bluetooth settings. It shows here once it's connected.") {
                    runCatching { ctx.startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                        .onFailure { app.showToast("This device has no Bluetooth settings") }
                }
                if (r.others.isNotEmpty()) {
                    HorizontalDivider(color = P.pal.line.color())
                    Muted("FLUIDMUSIC ON YOUR SERVER", 11.sp, Modifier.padding(top = 10.dp))
                }
                r.others.forEach { p ->
                    val on = r.target?.id == p.id
                    Row(Modifier.fillMaxWidth().tappable { r.select(if (on) null else p) }.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            when (p.kind) { "tv" -> Icons.Filled.Tv; "phone", "tablet" -> Icons.Filled.PhoneAndroid; else -> Icons.Filled.Computer },
                            null, tint = if (on) P.pal.accentInk.color() else P.pal.ink2.color(),
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            T(p.name, 15.sp, FontWeight.SemiBold, if (on) P.pal.accentInk.color() else P.pal.ink.color())
                            Muted(if (p.state.playing && p.state.title != null) "Playing ${p.state.title}" else "FluidMusic on your server", 12.sp)
                        }
                        if (on) Icon(Icons.Filled.Check, null, tint = P.pal.accentInk.color())
                    }
                }
                r.target?.let { Muted("Your controls here change what plays on ${it.name}. Each device keeps its own volume.", 12.sp, Modifier.padding(top = 8.dp)) }
            }
        },
    )
}

@Composable
private fun OutputRow(icon: ImageVector, name: String, sub: String, on: Boolean = false, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().tappable(onClick = onClick).semantics { selected = on }.padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = if (on) P.pal.accentInk.color() else P.pal.ink2.color())
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(name, 15.sp, FontWeight.SemiBold, if (on) P.pal.accentInk.color() else P.pal.ink.color())
            Muted(sub, 12.sp)
        }
        if (on) Icon(Icons.Filled.Check, null, tint = P.pal.accentInk.color())
    }
}

private fun outputIcon(k: OutputKind?): ImageVector = when (k) {
    OutputKind.Earpiece -> Icons.Filled.PhoneInTalk
    OutputKind.Wired, OutputKind.Usb -> Icons.Filled.Headphones
    OutputKind.Tv -> Icons.Filled.Tv
    OutputKind.Bluetooth -> Icons.Filled.Bluetooth
    else -> Icons.Filled.Speaker
}

@Composable
private fun outputName(o: Output): String = o.name ?: when (o.kind) {
    OutputKind.Speaker -> if (LocalTv.current) "TV speaker" else if (LocalConfiguration.current.smallestScreenWidthDp >= 600) "Tablet speaker" else "Phone speaker"
    OutputKind.Earpiece -> "Phone earpiece"
    OutputKind.Wired -> "Headphones"
    OutputKind.Usb -> "USB audio"
    OutputKind.Tv -> "HDMI"
    OutputKind.Bluetooth -> "Bluetooth device"
}

private fun outputSub(k: OutputKind): String = when (k) {
    OutputKind.Speaker -> "Out loud"
    OutputKind.Earpiece -> "Quiet, held to your ear like a call"
    OutputKind.Wired -> "Plugged in"
    OutputKind.Usb -> "Plugged in over USB"
    OutputKind.Tv -> "The screen or receiver plugged in over HDMI"
    OutputKind.Bluetooth -> "Bluetooth, connected"
}

/** Now playing's button for where the music comes out: shows it, and opens Play on to change it. */
@Composable
fun OutputChip(onClick: () -> Unit) {
    val target = remote().target
    val now = AudioOutputs.current
    val name = target?.name ?: now?.let { outputName(it) } ?: "Play on"
    val ink = if (target != null || now?.kind == OutputKind.Bluetooth) P.pal.accentInk.color() else P.pal.ink2.color()
    Row(
        Modifier.tappable(RoundedCornerShape(16.dp), onClick).background(P.pal.ctl.color())
            .semantics { contentDescription = "Playing on $name. Change where music plays" }
            .padding(horizontal = 12.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (target != null) Icons.Filled.Computer else outputIcon(now?.kind), null, Modifier.size(16.dp), tint = ink)
        Spacer(Modifier.width(6.dp))
        T(name, 13.sp, FontWeight.SemiBold, ink, Modifier.widthIn(max = 180.dp), maxLines = 1)
    }
}

/** The accent-coloured "Playing on" bar while another device plays. */
@Composable
fun PlayingOnBar(onOpen: () -> Unit) {
    val t = remote().target ?: return
    Box(Modifier.fillMaxWidth().tappable(RoundedCornerShape(0.dp), onOpen).background(P.pal.accent.color()).padding(horizontal = 16.dp, vertical = 5.dp)) {
        T("Playing on ${t.name}", 12.sp, FontWeight.Bold, Color.White, Modifier.align(Alignment.CenterEnd))
    }
}

@Composable
fun PrivacySection() {
    val app = LocalApp.current
    val d = discovery()
    val log = app.viewData.log ?: emptyList()
    // What may be looked up online is chosen per service.
    SetRow(
        "Services",
        if (app.inDecoy) "Nothing is looked up in this mode."
        else "Free music, radio, podcasts, lyrics and song details each have their own switch. Only genre and artist names, or the words you type, are sent. Never what you play or who you are.",
    ) { if (!app.inDecoy) Btn("Open") { Nav.go(Route.Settings("Services")) } }
    if (!app.inDecoy) SetRow(stringResource(R.string.privacy_radio_podcasts), stringResource(R.string.privacy_radio_podcasts_sub))
    if (!app.inDecoy) SearchHistorySection()
    if (!app.inDecoy) {
        val plays = app.viewData.history?.size ?: 0
        SetRow(
            "Listening history",
            if (plays == 0) "Plays that count (30 seconds, or half a song) are kept here for Rewind. None yet."
            else "${plays} plays kept, encrypted, for Rewind. They sync with your other devices. Nothing is uploaded anywhere else.",
        ) {
            if (plays > 0) Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn("Rewind") { RewindUi.open = true }
                Btn("Delete", danger = true) {
                    val now = System.currentTimeMillis()
                    app.update { it.copy(history = emptyList(), history_cleared_at = now) }
                    app.showToast("History deleted on every device you sync with")
                }
            }
        }
    }
    Row(Modifier.fillMaxWidth().padding(top = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        T("What left this device", 15.sp, FontWeight.SemiBold, modifier = Modifier.weight(1f))
        if (log.isNotEmpty()) Btn("Clear") { d.clearLog() }
    }
    Muted("Every lookup FluidMusic made for this profile, newest first. There's no analytics and no crash reporting.")
    if (log.isEmpty()) Muted("Nothing yet.", modifier = Modifier.padding(top = 8.dp))
    val fmt = remember { DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT) }
    log.take(100).forEach { l ->
        Column(Modifier.fillMaxWidth().padding(vertical = 6.dp).widthIn(max = 700.dp)) {
            Muted("${fmt.format(Date(l.at.toLong()))} · ${l.to}", 12.sp)
            T(l.what, 14.sp)
        }
    }
    if (d.homeAllowed) {
        Spacer(Modifier.height(8.dp))
        Btn("Look for new songs now") { d.load(force = true) }
    }
}
