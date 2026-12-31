package org.fluidmusic.android.ui

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.fluidmusic.android.BuildConfig
import org.fluidmusic.android.R
import org.fluidmusic.android.data.LanAnnouncer
import org.fluidmusic.android.data.LanFinder
import org.fluidmusic.android.data.LinkRequest
import org.fluidmusic.android.data.LocalNetwork
import org.fluidmusic.android.data.Nearby
import org.fluidmusic.android.data.NearbyDevice
import org.fluidmusic.android.data.ServerStatus
import org.fluidmusic.android.data.Sync
import org.fluidmusic.android.data.linkError

// Settings › Sync, when the music is on this device: sync with a computer,
// phone or tablet on the same network. No server, address or token. The words
// and the order are the ones in the computer app (NearbySync.tsx).

/** How many times it looks before waiting for "Look again". */
private const val ROUNDS = 10

/** Whether this app may reach the home network. Android 17 and later ask, the first time this is on screen. */
@Composable
internal fun rememberLocalNetwork(): Pair<Boolean, () -> Unit> {
    val ctx = LocalContext.current
    var ok by remember { mutableStateOf(LocalNetwork.allowed(ctx)) }
    var refused by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        ok = it
        refused = !it
    }
    LaunchedEffect(Unit) { if (!ok) ask.launch(LocalNetwork.PERMISSION) }
    // Allowed in Android's settings meanwhile.
    LifecycleResumeEffect(Unit) {
        ok = LocalNetwork.allowed(ctx)
        onPauseOrDispose {}
    }
    return ok to {
        if (refused) ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.packageName, null)))
        else ask.launch(LocalNetwork.PERMISSION)
    }
}

/** A server at home can't be reached on Android 17 without its permission, so ask when one is in use. */
@Composable
fun LocalNetworkWatch() {
    val app = LocalApp.current
    val c = app.conn
    val home = app.syncServer != null || c != null && !c.local && (c.linked || app.status == ServerStatus.Offline)
    if (!home || LocalNetwork.allowed(LocalContext.current)) return
    val (ok, _) = rememberLocalNetwork()
    LaunchedEffect(ok) { if (ok) app.refreshLibrary() }
}

/** The FluidMusic servers and apps on this network, while this is on screen. */
class LanSearch {
    var list by mutableStateOf<List<NearbyDevice>>(emptyList())
        internal set
    var looking by mutableStateOf(true)
        internal set
    internal var round by mutableIntStateOf(0)
    fun again() {
        round++
    }
}

@Composable
internal fun rememberLanSearch(ok: Boolean, ownId: String = ""): LanSearch {
    val ctx = LocalContext.current
    val s = remember { LanSearch() }
    LaunchedEffect(ok, ownId, s.round) {
        if (!ok) return@LaunchedEffect
        val finder = LanFinder(ctx.applicationContext)
        s.looking = true
        finder.start()
        try {
            repeat(ROUNDS) {
                runCatching { finder.search(ownId) }.onSuccess { s.list = it }
                delay(2000)
            }
            s.looking = false
        } finally {
            finder.stop()
        }
    }
    return s
}

/** The heading of a list from [rememberLanSearch], and what to do when Android blocks the network. */
@Composable
internal fun LanHeading(ok: Boolean, allow: () -> Unit, s: LanSearch) {
    Row(Modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        T(stringResource(R.string.lan_found), 15.sp, FontWeight.SemiBold)
        if (ok && !s.looking) Btn(stringResource(R.string.lan_again)) { s.again() }
    }
    if (!ok) {
        Muted(stringResource(R.string.lan_ask))
        Btn(stringResource(R.string.lan_allow), onClick = allow)
    }
}

@Composable
internal fun LanRow(name: String, sub: String, enabled: Boolean, onClick: () -> Unit) = Column(
    Modifier.fillMaxWidth().then(if (enabled) Modifier.tappable(onClick = onClick) else Modifier).padding(horizontal = 14.dp, vertical = 10.dp),
) {
    T(name, 15.sp, FontWeight.SemiBold, maxLines = 1)
    Muted(sub, 12.sp)
}

/** [fresh]: on a new device, which has no profile to share yet and gets one from the other. */
@Composable
fun NearbySync(sync: Sync, fresh: Boolean = false, onChange: () -> Unit = {}) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val changed by rememberUpdatedState(onChange)
    val near = remember { Nearby(ctx.applicationContext, app, sync) }
    val me = near.me
    // This device already is the one the others sync through.
    val hub = app.syncServer?.self == true
    val (ok, allow) = rememberLocalNetwork()
    var asks by remember { mutableStateOf<List<LinkRequest>>(emptyList()) }
    val seen = remember { mutableSetOf<String>() }
    var asked by remember { mutableStateOf<Pair<NearbyDevice, String>?>(null) }
    var busy by remember { mutableStateOf("") }
    var cancelled by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }

    // While this page is open, other devices can find this one.
    val announcer = remember { LanAnnouncer(ctx.applicationContext) }
    DisposableEffect(Unit) { onDispose { announcer.stop() } }
    if (!fresh) LaunchedEffect(ok, app.conn?.url) {
        while (ok) {
            runCatching { near.visible() }.onSuccess { v ->
                announcer.show(v.id, me, BuildConfig.VERSION_NAME, v.port)
                asks = v.requests.filter { it.id !in seen }
            }
            delay(1500)
        }
    }

    // Goes on if the page is left, so the two sides can't end up half linked.
    fun ask(d: NearbyDevice) {
        err = ""
        busy = d.id
        cancelled = false
        app.scope.launch {
            try {
                asked = d to near.ask(d)
                val name = near.finish(fresh)
                app.showToast(app.str(R.string.near_syncing, name))
                changed()
            } catch (e: Exception) {
                if (!cancelled) err = linkError(e)
            } finally {
                asked = null
                busy = ""
            }
        }
    }

    Column(Modifier.fillMaxWidth()) {
        if (!fresh) T(stringResource(R.string.near_title), 15.sp, FontWeight.SemiBold)
        Muted(if (fresh) stringResource(R.string.near_fresh) else if (hub) stringResource(R.string.near_more, me) else stringResource(R.string.near_how))
        if (!fresh && !hub) listOf(R.string.near_step1, R.string.near_step2, R.string.near_step3).forEachIndexed { i, s -> Step(i + 1, stringResource(s)) }
        if (hub) {
            if (!ok) {
                Muted(stringResource(R.string.lan_ask))
                Btn(stringResource(R.string.lan_allow), onClick = allow)
            }
        } else {
            // Its own library has the same id here and on the network.
            val s = rememberLanSearch(ok, app.health?.id ?: "")
            LanHeading(ok, allow, s)
            val list = s.list.filter { it.app }
            list.forEach { d ->
                val sub = when {
                    !d.reachable -> stringResource(R.string.near_blocked, d.name, me)
                    busy == d.id -> stringResource(R.string.near_asking)
                    else -> stringResource(R.string.near_tap)
                }
                LanRow(d.name, sub, busy.isEmpty() && d.reachable) { ask(d) }
            }
            if (ok && list.isEmpty()) Muted(stringResource(if (s.looking) R.string.near_wait else R.string.near_none))
            Muted(stringResource(R.string.near_me, me), 12.sp)
        }
        Problem(err)
        Spacer(Modifier.height(10.dp))
    }

    val a = asked
    val r = asks.firstOrNull()
    if (a != null) {
        val stop = {
            cancelled = true
            app.scope.launch { runCatching { near.cancel() } }
            Unit
        }
        Sheet(stringResource(R.string.near_same, a.first.name), onClose = stop, no = stringResource(R.string.btn_cancel) to stop) {
            Digits(a.second)
            Muted(stringResource(R.string.near_sameWhy, a.first.name))
        }
    } else if (r != null) Approve(r, near) {
        seen += r.id
        asks = asks.filter { it.id != r.id }
        changed()
    }
}

@Composable
private fun Approve(r: LinkRequest, near: Nearby, done: () -> Unit) {
    val app = LocalApp.current
    var busy by remember(r.id) { mutableStateOf(false) }
    var err by remember(r.id) { mutableStateOf("") }
    val no = {
        if (!busy) {
            app.scope.launch { runCatching { near.deny(r) } }
            done()
        }
    }
    val yes = {
        if (!busy) {
            busy = true
            err = ""
            app.scope.launch {
                try {
                    near.approve(r)
                    app.showToast(app.str(R.string.near_syncing, r.name))
                    done()
                } catch (e: Exception) {
                    err = linkError(e)
                    busy = false
                }
            }
        }
    }
    Sheet(
        stringResource(R.string.near_ask, r.name), onClose = no,
        yes = stringResource(if (busy) R.string.near_linking else R.string.link_same) to yes,
        no = stringResource(R.string.link_different) to no,
    ) {
        Muted(stringResource(R.string.near_check))
        Digits(r.digits)
        Muted(stringResource(R.string.near_what))
        Problem(err)
    }
}
