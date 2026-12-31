package org.fluidmusic.android.ui

import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.fluidmusic.android.R
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.ConfirmYou
import org.fluidmusic.android.data.Fingerprint
import org.fluidmusic.android.data.LinkCode
import org.fluidmusic.android.data.LinkConnection
import org.fluidmusic.android.data.LinkEvent
import org.fluidmusic.android.data.LinkRequest
import org.fluidmusic.android.data.LinkTest
import org.fluidmusic.android.data.LinkedDevice
import org.fluidmusic.android.data.Net
import org.fluidmusic.android.data.askLink
import org.fluidmusic.android.data.linkError
import org.fluidmusic.android.data.newRequest
import org.fluidmusic.android.data.upgradeLink

// Linking and the encrypted connection. The words and the order are the ones
// in mockups/connections, the same as in the computer app.

internal val Bad = Color(0xFFFF6961)
internal val Good = Color(0xFF30D158)

@Composable
private fun permission(p: String) = stringResource(
    when (p) { "full" -> R.string.link_full; "listen" -> R.string.link_listen; "sync" -> R.string.link_sync; else -> R.string.link_backups },
)

private fun ago(at: Long): String =
    DateUtils.getRelativeTimeSpanString(at * 1000, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString()

@Composable
internal fun Digits(d: String) = T(d, 40.sp, FontWeight.Bold, modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp), align = TextAlign.Center)

@Composable
internal fun Problem(text: String) {
    if (text.isNotEmpty()) T(text, 13.sp, color = Bad, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive })
}

@Composable
internal fun Sheet(title: String, onClose: () -> Unit, yes: Pair<String, () -> Unit>? = null, no: Pair<String, () -> Unit>? = null, body: @Composable () -> Unit) {
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(title) },
        text = { Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) { body() } },
        confirmButton = { yes?.let { (t, f) -> TextButton(onClick = f) { Text(t) } } },
        dismissButton = { no?.let { (t, f) -> TextButton(onClick = f) { Text(t) } } },
    )
}

// ---------- first connection ----------

/** Address and code, then the number to compare. */
@Composable
fun LinkThisDevice(onToken: (() -> Unit)? = null, onBack: () -> Unit) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val tv = LocalTv.current
    var address by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var digits by remember { mutableStateOf("") }
    var scanning by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    fun go(to: String, withCode: String) {
        if (busy) return
        busy = true
        err = ""
        scope.launch {
            try {
                digits = askLink(ctx, to.trim(), withCode).digits
                app.finishLink()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                digits = ""
                err = linkError(e)
            } finally {
                busy = false
            }
        }
    }
    androidx.activity.compose.BackHandler(onBack = onBack)
    SetupBackdrop {
        if (digits.isNotEmpty()) {
            T(stringResource(R.string.link_matches), 26.sp, FontWeight.ExtraBold, align = TextAlign.Center)
            Digits(digits)
            Muted(stringResource(R.string.link_matchesWhy), 14.sp, align = TextAlign.Center)
            Btn(stringResource(R.string.link_back), onClick = onBack)
            return@SetupBackdrop
        }
        T(stringResource(R.string.link_toServer), 26.sp, FontWeight.ExtraBold, align = TextAlign.Center)
        Muted(stringResource(R.string.link_toServerWhy), 14.sp, align = TextAlign.Center)
        if (scanning) {
            QrScanner {
                scanning = false
                go(it, "")
            }
            Btn(stringResource(R.string.btn_cancel)) { scanning = false }
            return@SetupBackdrop
        }
        if (!tv && remember { hasCamera(ctx) }) {
            Btn(stringResource(if (busy) R.string.link_connecting else R.string.link_scan), primary = true, enabled = !busy) { err = ""; scanning = true }
        }
        // From the list there's no code: someone still has to approve it.
        LanChoices(address, link = true) { address = it; go(it, "") }
        Muted(stringResource(R.string.link_orType), 13.sp, align = TextAlign.Center)
        val where = stringResource(R.string.link_address)
        val what = stringResource(R.string.link_code)
        if (tv) TvTextField(address, { address = it }, where) else Field(address, { address = it }, where)
        if (tv) TvTextField(code, { code = it }, what) else Field(code, { code = it.uppercase() }, what)
        Problem(err)
        Btn(stringResource(if (busy) R.string.link_connecting else R.string.link_continue), primary = true, enabled = !busy && address.isNotBlank() && code.isNotBlank()) { go(address, code) }
        Btn(stringResource(R.string.link_back), onClick = onBack)
        if (onToken != null) QuietLink(stringResource(R.string.link_orToken), onClick = onToken)
    }
}

// ---------- confirm it's you ----------

/** Asks for a fingerprint, or the profile's PIN or password (or just a yes, without one). */
@Composable
fun ConfirmYouHost() {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val asking = ConfirmYou.asking ?: return
    val scope = rememberCoroutineScope()
    val a = app.active
    val lock = app.profiles.firstOrNull { it.id == a?.id }?.lock
    var secret by remember(asking) { mutableStateOf("") }
    var err by remember(asking) { mutableStateOf("") }
    var busy by remember(asking) { mutableStateOf(false) }
    val wrong = stringResource(if (lock == "pin") R.string.you_wrongPin else R.string.you_wrongPassword)
    fun check(typed: String) {
        if (busy || typed.isEmpty()) return
        busy = true
        scope.launch {
            val ok = app.checkNormalSecret(typed)
            busy = false
            secret = ""
            if (ok) ConfirmYou.answer(true) else err = wrong
        }
    }
    val title = stringResource(R.string.you_title)
    val sub = stringResource(R.string.you_why)
    val cancel = stringResource(R.string.btn_cancel)
    val finger = lock != null && a != null && Fingerprint.isOn(ctx, a.id)
    LaunchedEffect(asking) {
        if (finger && a != null) Fingerprint.unlock(ctx, a.id, title, sub, cancel) { s, _ -> if (s != null) check(s) }
    }
    Sheet(
        title, onClose = { ConfirmYou.answer(false) },
        yes = stringResource(R.string.you_confirm) to { if (lock == null) ConfirmYou.answer(true) else check(secret) },
        no = cancel to { ConfirmYou.answer(false) },
    ) {
        Muted(stringResource(if (lock == null) R.string.you_whyNoLock else R.string.you_why))
        if (lock != null) SecretField(lock, secret, { secret = it }, onDone = { check(secret) })
        Problem(err)
    }
}

/** Looks for the best way to the server again when the network changes. */
@Composable
fun LinkWatch() {
    val app = LocalApp.current
    LaunchedEffect(Net.internet, app.conn?.url) {
        if (app.conn?.linked == true) runCatching { app.api?.recheckRoutes() }
    }
}

/** Says what other devices did away from home, each time the app is opened. */
@Composable
fun LinkNews() {
    val app = LocalApp.current
    val screen = LocalLifecycleOwner.current.lifecycle
    var news by remember { mutableStateOf<List<LinkEvent>>(emptyList()) }
    LaunchedEffect(app.conn?.url) {
        if (app.conn?.linked != true) return@LaunchedEffect
        screen.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            // Servers from before this, and devices without the full app, have none.
            news = news + (runCatching { app.api?.linkNews() }.getOrNull() ?: emptyList())
        }
    }
    if (news.isEmpty()) return
    val close = { news = emptyList() }
    Sheet(stringResource(R.string.link_news), close, yes = stringResource(R.string.link_done) to close) {
        news.forEach { n ->
            Column {
                T(stringResource(R.string.link_newsLine, n.who, n.what), 15.sp, FontWeight.SemiBold)
                Muted(ago(n.at), 12.sp)
            }
        }
        Muted(stringResource(R.string.link_newsWhy))
    }
}

// ---------- linked devices ----------

/** Settings › Server, for admins and linked devices with the full app. */
@Composable
fun LinkedDevices() {
    val app = LocalApp.current
    if (app.conn?.local == true) return
    var list by remember { mutableStateOf<List<LinkedDevice>>(emptyList()) }
    var status by remember { mutableIntStateOf(200) }
    var mine by remember { mutableStateOf("") }
    var rev by remember { mutableIntStateOf(0) }
    var adding by remember { mutableStateOf(false) }
    var open by remember { mutableStateOf<LinkedDevice?>(null) }
    LaunchedEffect(app.api, rev) {
        val api = app.api ?: return@LaunchedEffect
        try {
            list = api.linkedDevices()
            status = 200
        } catch (e: ApiException) {
            status = e.status
        }
        if (api.conn.linked) mine = runCatching { api.connection().device }.getOrDefault("")
    }
    // A server from before linking.
    if (status == 404) return
    Spacer(Modifier.height(12.dp))
    T(stringResource(R.string.link_title), 17.sp, FontWeight.Bold)
    Muted(stringResource(if (status == 403) R.string.link_onlyHome else R.string.link_sub))
    if (status != 403) {
        list.forEach { d ->
            Row(Modifier.fillMaxWidth().tappable { open = d }.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    T(if (d.id == mine) "${d.name} · ${stringResource(R.string.link_thisDevice)}" else d.name, 14.sp, FontWeight.SemiBold, maxLines = 2)
                    Muted(listOfNotNull(permission(d.permission), d.last_seen?.let { stringResource(R.string.link_lastSeen, ago(it)) }).joinToString(" · "), 12.sp)
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Btn(stringResource(R.string.link_add)) { adding = true }
    }
    if (adding) LinkADevice(onClose = { adding = false }, onLinked = { rev++ })
    open?.let { d -> DeviceSheet(d, d.id == mine, onClose = { open = null }, changed = { rev++ }) }
}

/** Runs [f], and says what went wrong in [say] unless the person cancelled "Confirm it's you". */
internal suspend fun trying(say: (String) -> Unit, f: suspend () -> Unit) {
    say("")
    try {
        f()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        if ((e as? ApiException)?.status != 428) say(linkError(e))
    }
}

/** Shows a code, then asks to approve the device that used it. */
@Composable
private fun LinkADevice(onClose: () -> Unit, onLinked: () -> Unit) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var code by remember { mutableStateOf<LinkCode?>(null) }
    var asks by remember { mutableStateOf<LinkRequest?>(null) }
    var step by remember { mutableStateOf("start") }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    val ranOut = stringResource(R.string.link_ranOut)
    fun act(f: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            trying({ err = it }, f)
            busy = false
        }
    }
    // While the code is up, look for the device that used it.
    LaunchedEffect(code) {
        val c = code ?: return@LaunchedEffect
        val end = System.currentTimeMillis() + c.seconds * 1000L
        var before: Set<String>? = null
        while (asks == null) {
            if (System.currentTimeMillis() > end) {
                code = null
                err = ranOut
                break
            }
            runCatching { app.api!!.linkRequests() }.getOrNull()?.let { now ->
                asks = newRequest(before ?: now.map { it.id }.toSet().also { before = it }, now)
            }
            delay(1500)
        }
    }
    val done = stringResource(R.string.link_done)
    val a = asks
    val c = code
    when {
        step == "done" && a != null -> Sheet(stringResource(R.string.link_isLinked, a.name), onClose, yes = done to onClose) { Muted(permission(a.wants)) }
        step == "no" -> Sheet(
            stringResource(R.string.link_stopped), onClose,
            yes = stringResource(R.string.link_again) to { asks = null; code = null; step = "start" },
        ) { Muted(stringResource(R.string.link_stoppedWhy)) }
        a != null -> Sheet(
            stringResource(R.string.link_ask, a.name), onClose,
            yes = stringResource(R.string.link_same) to { act { app.api!!.approveLink(a.id, a.wants); step = "done"; onLinked() } },
            no = stringResource(R.string.link_different) to { act { app.api!!.denyLink(a.id); step = "no" } },
        ) {
            Muted(stringResource(R.string.link_check))
            Digits(a.digits)
            Muted(stringResource(R.string.link_itMay, permission(a.wants)))
            Problem(err)
        }
        c != null -> Sheet(stringResource(R.string.link_typeThis), onClose, no = stringResource(R.string.btn_cancel) to onClose) {
            Muted(stringResource(R.string.link_pick))
            val address = c.addresses.firstOrNull() ?: app.conn?.takeIf { !it.linked }?.url
            if (address != null) {
                Muted(stringResource(R.string.link_address), 12.sp)
                T(address, 18.sp, FontWeight.SemiBold)
            } else Muted(stringResource(R.string.link_noAddress))
            Muted(stringResource(R.string.link_code), 12.sp)
            T(c.code, 28.sp, FontWeight.Bold)
            Muted(stringResource(R.string.link_once), 12.sp)
            if (c.qr_rows.isNotEmpty()) {
                var qr by remember { mutableStateOf(false) }
                if (qr) QrCode(c.qr_rows) else Btn(stringResource(R.string.link_qrMore)) { qr = true }
            }
            Muted(stringResource(R.string.link_waiting), 12.sp)
        }
        else -> Sheet(
            stringResource(R.string.link_openThere), onClose,
            yes = stringResource(R.string.link_showCode) to { act { code = app.api!!.newLinkCode() } },
            no = stringResource(R.string.btn_cancel) to onClose,
        ) {
            Muted(stringResource(R.string.link_openThereWhy))
            Problem(err)
        }
    }
}

@Composable
internal fun Fact(k: String, v: String) = Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
    Muted(k)
    Spacer(Modifier.width(16.dp))
    T(v, 13.sp, modifier = Modifier.weight(1f, fill = false), align = TextAlign.End)
}

@Composable
private fun DeviceSheet(d: LinkedDevice, mine: Boolean, onClose: () -> Unit, changed: () -> Unit) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf<String?>(null) }
    var gone by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    val works = stringResource(R.string.link_again2)
    fun act(f: suspend () -> Unit) = scope.launch { trying({ err = it }) { f(); changed() } }
    val done = stringResource(R.string.link_done) to onClose
    if (gone) return Sheet(
        stringResource(R.string.link_cutOff, d.name), onClose, yes = done,
        no = stringResource(R.string.link_undo) to { act { app.api!!.restoreLinked(d.id); app.showToast(works); onClose() }; Unit },
    ) {
        Muted(stringResource(R.string.link_cutOffWhy))
        Problem(err)
    }
    Sheet(d.name, onClose, yes = done) {
        val never = stringResource(R.string.link_never)
        Fact(stringResource(R.string.link_allowed), permission(d.permission))
        Fact(
            stringResource(R.string.link_through),
            when (d.route) { "home" -> stringResource(R.string.link_route_home); "vpn" -> stringResource(R.string.link_route_vpn); "public" -> stringResource(R.string.link_route_public); else -> never },
        )
        Fact(stringResource(R.string.link_key), stringResource(if (d.key == "Security chip") R.string.link_keyChip else R.string.link_keyFile))
        Fact(stringResource(R.string.link_by), if (d.approved_by == "this server") stringResource(R.string.link_byServer) else d.approved_by)
        Fact(stringResource(R.string.link_seen), d.last_seen?.let(::ago) ?: never)
        Problem(err)
        val typed = name
        if (typed != null) {
            val label = stringResource(R.string.link_newName)
            if (LocalTv.current) TvTextField(typed, { name = it.take(60) }, label) else Field(typed, { name = it.take(60) }, label)
            Btn(stringResource(R.string.link_saveName), primary = true, enabled = typed.isNotBlank()) { act { app.api!!.renameLinked(d.id, typed.trim()); onClose() } }
        } else Btn(stringResource(R.string.link_rename)) { name = d.name }
        if (!mine) Btn(stringResource(if (d.kind == "server" || d.kind == "script") R.string.link_remove else R.string.link_lost), danger = true) {
            act { app.api!!.removeLinked(d.id); gone = true }
        }
    }
}

// ---------- this device's own link ----------

/** How this device reaches its server, or the offer to link it properly. */
@Composable
fun ThisConnection() {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val c = app.conn ?: return
    if (c.local) return
    var st by remember { mutableStateOf<LinkConnection?>(null) }
    var rev by remember { mutableIntStateOf(0) }
    var testing by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    LaunchedEffect(c, rev) { if (c.linked) st = runCatching { app.api!!.connection() }.getOrNull() }
    if (!c.linked) {
        // Only an admin's device may approve itself, on its main server.
        if (app.me?.role != "admin" || app.usingBackup != null) return
        val upgraded = stringResource(R.string.conn_upgraded)
        val old = stringResource(R.string.conn_oldServer)
        val home = stringResource(R.string.conn_upgradeHome)
        SetRow(stringResource(R.string.conn_upgrade), stringResource(R.string.conn_upgradeWhy), below = if (err.isEmpty()) null else ({ Problem(err) })) {
            Btn(stringResource(if (busy) R.string.conn_upgrading else R.string.conn_upgrade), enabled = !busy) {
                busy = true
                err = ""
                // Goes on if the screen is left, so the two sides can't end up half linked.
                app.scope.launch {
                    try {
                        upgradeLink(ctx.applicationContext, app)
                        app.showToast(upgraded)
                    } catch (e: Exception) {
                        err = when ((e as? ApiException)?.status) { 404 -> old; 403 -> home; else -> linkError(e) }
                    } finally {
                        busy = false
                    }
                }
            }
        }
        return
    }
    SetRow(
        stringResource(R.string.test_title),
        st?.route?.let { stringResource(R.string.conn_through, it) } ?: stringResource(R.string.conn_not),
    ) { Btn(stringResource(R.string.test_go)) { testing = true } }
    SetRow(stringResource(R.string.conn_never), stringResource(R.string.conn_neverWhy)) {
        Toggle(st?.never_public == true, stringResource(R.string.conn_never)) {
            app.scope.launch {
                runCatching { app.api!!.setNeverPublic(st?.never_public != true) }.onFailure { app.showToast(linkError(it)) }
                rev++
            }
        }
    }
    Muted(stringResource(R.string.conn_foot), 12.sp)
    if (testing) TestConnection { testing = false; rev++ }
}

@Composable
private fun TestConnection(onClose: () -> Unit) {
    val app = LocalApp.current
    var rows by remember { mutableStateOf<List<LinkTest>?>(null) }
    var err by remember { mutableStateOf("") }
    var run by remember { mutableIntStateOf(0) }
    LaunchedEffect(run) {
        rows = null
        trying({ err = it }) { rows = app.api!!.testConnection() }
    }
    val r = rows
    val works = r?.any { it.what.startsWith("Connected through") } == true
    val title = when {
        r == null && err.isEmpty() -> R.string.test_running
        works -> R.string.test_works
        else -> R.string.test_problem
    }
    Sheet(stringResource(title), onClose, yes = stringResource(R.string.link_done) to onClose, no = stringResource(R.string.test_again) to { run += 1 }) {
        Problem(err)
        r?.let { TestRows(it) }
    }
}

/** The rows of a connection test. */
@Composable
internal fun TestRows(rows: List<LinkTest>) = rows.forEach { x ->
    val said = stringResource(when (x.ok) { true -> R.string.test_ok; false -> R.string.test_bad; null -> R.string.test_idle })
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
        T(when (x.ok) { true -> "✓"; false -> "✗"; null -> "–" }, 15.sp, FontWeight.Bold, when (x.ok) { true -> Good; false -> Bad; null -> P.pal.muted.color() }, Modifier.width(24.dp).semantics { stateDescription = said })
        Column {
            T(x.what, 14.sp, FontWeight.SemiBold)
            if (x.note.isNotEmpty()) Muted(x.note, 12.sp)
        }
    }
}
