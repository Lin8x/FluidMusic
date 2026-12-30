package org.fluidmusic.android.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.fluidmusic.android.R
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.AwayEasy
import org.fluidmusic.android.data.AwayGuide
import org.fluidmusic.android.data.AwayLeft
import org.fluidmusic.android.data.AwayMark
import org.fluidmusic.android.data.AwayMethod
import org.fluidmusic.android.data.AwayState
import org.fluidmusic.android.data.AwayStep
import org.fluidmusic.android.data.AwayWay
import org.fluidmusic.android.data.LinkTest
import org.fluidmusic.android.data.awayProgress

// Settings › Server › Connect away from home. The order and the words are the
// ones in mockups/connections, the same as in the computer app.

private val Care = Color(0xFFFFB340)

private fun browse(ctx: Context, url: String) {
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
}

@Composable
private fun CopyLine(label: String, value: String) {
    val ctx = LocalContext.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Muted(label, 12.sp)
            T(value, 14.sp, FontWeight.SemiBold)
        }
        Spacer(Modifier.width(8.dp))
        Btn(stringResource(R.string.link_copy)) { ctx.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(label, value)) }
    }
}

@Composable
private fun Choice(on: Boolean, title: String, sub: String, onClick: () -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier.fillMaxWidth().border(if (on) 2.dp else 1.dp, if (on) P.pal.accent.color() else P.pal.ctl.color(), shape)
            .tappable(shape, onClick).semantics { selected = on }.padding(12.dp),
    ) {
        T(title, 14.sp, FontWeight.SemiBold)
        Muted(sub, 12.sp)
    }
}

@Composable
private fun Count(n: Int, of: Int) = Muted(stringResource(R.string.away_step, n, of), 12.sp)

/** Shows [body] with one way out: closing. The other choices are buttons in it. */
@Composable
private fun Card(title: String, onClose: () -> Unit, body: @Composable () -> Unit) = Sheet(title, onClose, no = stringResource(R.string.away_close) to onClose, body = body)

/** For whoever may manage this server; nothing on servers that can't do this. */
@Composable
fun AwayFromHome() {
    val app = LocalApp.current
    if (app.conn?.local == true) return
    var st by remember { mutableStateOf<AwayState?>(null) }
    var rev by remember { mutableIntStateOf(0) }
    var adding by remember { mutableStateOf(false) }
    var open by remember { mutableStateOf<AwayWay?>(null) }
    LaunchedEffect(app.api, rev) { st = runCatching { app.api!!.away() }.getOrNull() }
    val s = st ?: return
    val tv = LocalTv.current
    Spacer(Modifier.height(12.dp))
    T(stringResource(R.string.away_title), 17.sp, FontWeight.Bold)
    Muted(stringResource(R.string.away_foot))
    s.ways.forEach { w ->
        SetRow(w.name, if (w.working == false) w.problem ?: stringResource(R.string.away_notWorking) else w.url) {
            Btn(stringResource(R.string.away_manage)) { open = w }
        }
    }
    val none = s.ways.isEmpty()
    SetRow(
        stringResource(if (none) R.string.away_notSet else R.string.away_another),
        stringResource(if (tv) R.string.away_onTv else R.string.away_askWhy),
    ) { if (!tv) Btn(stringResource(if (none) R.string.away_setUp else R.string.away_add), primary = none) { adding = true } }
    if (adding) ConnectAway { adding = false; rev++ }
    open?.let { w -> WaySheet(w) { open = null; rev++ } }
}

@Composable
private fun WaySheet(w: AwayWay, onClose: () -> Unit) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var rows by remember { mutableStateOf<List<LinkTest>?>(null) }
    var left by remember { mutableStateOf<AwayLeft?>(null) }
    var off by remember { mutableStateOf(false) }
    var sure by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    fun act(f: suspend () -> Unit) {
        busy = true
        scope.launch { trying({ err = it }, f); busy = false }
    }
    if (off) return Card(stringResource(R.string.away_isOff, w.name), onClose) {
        val l = left
        if (l == null) Muted(stringResource(R.string.away_offWhy)) else {
            Muted(stringResource(R.string.away_left))
            T("• " + stringResource(R.string.away_leftTunnel, l.tunnel))
            T("• " + stringResource(R.string.away_leftAddress, l.address))
            if (l.gate) T("• " + stringResource(R.string.away_leftGate))
        }
    }
    Card(w.name, onClose) {
        CopyLine(stringResource(R.string.link_address), w.url)
        Problem(w.problem.orEmpty())
        Problem(err)
        rows?.let { TestRows(it) }
        if (sure) {
            Muted(stringResource(R.string.away_offSure))
            Btn(stringResource(R.string.away_off), danger = true, enabled = !busy) { act { left = app.api!!.awayOff(w.kind); off = true } }
        } else {
            Btn(stringResource(if (busy) R.string.test_running else R.string.test_go), primary = true, enabled = !busy) { act { rows = app.api!!.awayTest(w.kind, false) } }
            Btn(stringResource(R.string.away_off)) { sure = true }
        }
    }
}

/** The whole guide. */
@Composable
private fun ConnectAway(onClose: () -> Unit) {
    val app = LocalApp.current
    var guide by remember { mutableStateOf<AwayGuide?>(null) }
    var st by remember { mutableStateOf<AwayState?>(null) }
    var err by remember { mutableStateOf("") }
    var at by remember { mutableStateOf("") }
    var pick by remember { mutableStateOf("cloudflare") }
    LaunchedEffect(Unit) {
        trying({ err = it }) {
            val s = app.api!!.away()
            guide = app.api!!.awayGuide()
            st = s
            if (s.no_easy != null) pick = "cfmanual"
            // Straight to the easy setup, unless it can't run or something is set up already.
            at = if (AwayEasy.kept != null || (s.no_easy == null && s.ways.isEmpty())) "easy" else "methods"
        }
    }
    val g = guide
    val s = st
    when {
        g == null || s == null || at.isEmpty() -> Card(stringResource(R.string.away_title), onClose) { Problem(err) }
        at == "done" -> Card(stringResource(R.string.away_anywhere), onClose) { Muted(stringResource(R.string.away_anywhereWhy)) }
        at == "easy" -> Easy(g, onClose, onOther = { at = "methods" }, onDone = { at = "done" })
        at == "methods" -> Card(stringResource(R.string.away_choose), onClose) {
            s.no_easy?.let { Muted(stringResource(R.string.away_noEasy, it)) }
            g.methods.filter { it.id != "cloudflare" || s.no_easy == null }.forEach { m ->
                Choice(m.id == pick, listOfNotNull(m.name, m.tag).joinToString(" · "), m.line) { pick = m.id }
            }
            Btn(stringResource(R.string.link_continue), primary = true) {
                if (pick == "home") onClose() else at = if (pick == "cloudflare") "easy" else pick
            }
        }
        else -> ByHand(g.methods.first { it.id == at }, onClose, onBack = { at = "methods" }, onDone = { at = "done" })
    }
}

@Composable
private fun ByHand(m: AwayMethod, onClose: () -> Unit, onBack: () -> Unit, onDone: () -> Unit) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    // -1 is the overview; after the last step comes the address.
    var n by remember { mutableIntStateOf(-1) }
    var url by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    fun act(f: suspend () -> Unit) {
        busy = true
        scope.launch { trying({ err = it }, f); busy = false }
    }
    val s: AwayStep? = m.steps.getOrNull(n)
    val back = stringResource(R.string.link_back)
    when {
        n < 0 -> Card(m.name, onClose) {
            Muted(m.line)
            m.warn?.let { T(it, 13.sp, color = Care) }
            Fact(stringResource(R.string.away_need), m.need)
            Fact(stringResource(R.string.away_takes), m.time)
            Problem(err)
            // A tunnel or proxy needs the server's remote listener; a VPN doesn't.
            Btn(stringResource(R.string.away_start), primary = true, enabled = !busy) { act { if (m.kind != "vpn") app.api!!.awayReady(); n = 0 } }
            Btn(back, onClick = onBack)
        }
        s != null -> Card(s.title, onClose) {
            Count(n + 1, m.steps.size + 1)
            T(s.text)
            s.copy.forEach { (k, v) -> CopyLine(k, v) }
            s.why?.let { Muted(it) }
            s.open?.let { (label, to) -> Btn(label) { browse(ctx, to) } }
            Btn(stringResource(R.string.away_next), primary = true) { n++ }
            Btn(back) { n-- }
        }
        else -> Card(stringResource(R.string.away_giveAddress), onClose) {
            Count(n + 1, m.steps.size + 1)
            Muted(stringResource(R.string.away_giveAddressWhy))
            Field(url, { url = it; err = "" }, m.address.orEmpty())
            Problem(err)
            Btn(stringResource(if (busy) R.string.away_checking else R.string.away_check), primary = true, enabled = !busy && url.isNotBlank()) {
                act { app.api!!.awayAdd(m.kind!!, url.trim()); onDone() }
            }
            Btn(back) { n-- }
        }
    }
}

/** Cloudflare, with a one-time setup token. */
@Composable
private fun Easy(g: AwayGuide, onClose: () -> Unit, onOther: () -> Unit, onDone: () -> Unit) {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val e = remember { AwayEasy.kept ?: AwayEasy().also { AwayEasy.kept = it } }
    var secret by remember { mutableStateOf("") }
    var tooMuch by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    var st by remember { mutableStateOf<AwayState?>(null) }
    var rows by remember { mutableStateOf<List<LinkTest>?>(null) }
    fun to(step: String) {
        err = ""
        secret = ""
        tooMuch = false
        e.step = step
    }
    /** The server forgets the token now, not in an hour. */
    fun end(then: () -> Unit) {
        val api = app.api
        if (e.step != "making") app.scope.launch { runCatching { api?.awayForget() } }
        AwayEasy.kept = null
        then()
    }
    fun act(f: suspend () -> Unit) {
        busy = true
        scope.launch {
            trying({ err = it }) {
                try {
                    f()
                } catch (x: ApiException) {
                    if (x.status == 410) e.step = "paste"
                    throw x
                }
            }
            busy = false
        }
    }
    fun test() = act { rows = null; rows = app.api!!.awayTest("cloudflare", true) }
    val close = { end(onClose) }
    val next = stringResource(if (busy) R.string.away_checking else R.string.link_continue)
    when (e.step) {
        "account" -> Card(g.easy[0].title, close) {
            Count(1, 4)
            T(g.easy[0].text)
            g.easy[0].why?.let { Muted(it) }
            Btn(stringResource(R.string.away_openCloudflare), primary = true) { browse(ctx, g.links.account) }
            Btn(stringResource(R.string.away_passkeyOn)) { to("create") }
            Btn(stringResource(R.string.away_moreOptions)) { end(onOther) }
        }
        "create" -> Card(g.easy[1].title, close) {
            Count(2, 4)
            T(g.easy[1].text)
            g.token.forEach { b ->
                Row(Modifier.fillMaxWidth()) {
                    T("✓", 14.sp, FontWeight.Bold, Good, Modifier.width(24.dp))
                    Column {
                        T(b.what)
                        Muted(b.name, 11.sp)
                    }
                }
            }
            g.easy[1].why?.let { Muted(it) }
            Btn(stringResource(R.string.away_openTokens), primary = true) { browse(ctx, g.links.setup) }
            Btn(stringResource(R.string.away_copied)) { to("paste") }
        }
        "paste" -> Card(stringResource(R.string.away_paste), close) {
            Count(3, 4)
            Field(secret, { secret = it }, stringResource(R.string.away_setupToken), password = true)
            Muted(stringResource(R.string.away_pasteWhy))
            Problem(err)
            Btn(next, primary = true, enabled = !busy && secret.isNotBlank()) {
                act {
                    val r = app.api!!.awayToken(secret.trim())
                    e.domains = r.domains
                    e.domain = r.domains.first()
                    e.more = r.more
                    to("domain")
                }
            }
            if (err.isNotEmpty()) Btn(stringResource(R.string.away_newToken)) { browse(ctx, g.links.setup) }
        }
        "domain" -> Card(stringResource(R.string.away_whichDomain), close) {
            Count(3, 4)
            if (e.more) T(stringResource(R.string.away_tooMuchSetup), 13.sp, color = Care)
            e.domains.forEach { d -> Choice(d == e.domain, d, stringResource(R.string.away_appsUse, "music-api.$d")) { e.domain = d } }
            Problem(err)
            Btn(next, primary = true, enabled = !busy) { act { e.host = app.api!!.awayDomain(e.domain); to("key") } }
            if (err.isNotEmpty()) {
                Btn(stringResource(R.string.away_newToken)) { browse(ctx, g.links.setup) }
                Btn(stringResource(R.string.away_pasteOther)) { to("paste") }
            }
        }
        "key" -> Card(stringResource(R.string.away_smallKey), close) {
            Count(3, 4)
            T(stringResource(R.string.away_smallKeyText, e.domain))
            Muted(stringResource(R.string.away_smallKeyWhy))
            Btn(stringResource(R.string.away_openTokens), primary = secret.isEmpty()) { browse(ctx, g.links.small) }
            Field(secret, { secret = it; tooMuch = false }, stringResource(R.string.away_smallKeyField), password = true)
            if (tooMuch) T(stringResource(R.string.away_tooMuchKey), 13.sp, color = Care, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive })
            Problem(err)
            Btn(if (tooMuch) stringResource(R.string.away_keepAnyway) else next, primary = !tooMuch, enabled = !busy && secret.isNotBlank()) {
                act {
                    val anyway = tooMuch
                    if (app.api!!.awayKey(e.domain, secret.trim(), anyway) && !anyway) tooMuch = true else {
                        e.gate = true
                        to("list")
                    }
                }
            }
            Btn(stringResource(R.string.away_noGate)) { e.gate = false; to("list") }
        }
        "list" -> Card(stringResource(R.string.away_willAdd), close) {
            Count(3, 4)
            Fact(stringResource(R.string.away_tunnel), stringResource(R.string.away_tunnelWhy))
            Fact(e.host, stringResource(R.string.away_addressWhy))
            if (e.gate) Fact(stringResource(R.string.away_gate), stringResource(R.string.away_gateWhy))
            else Fact(stringResource(R.string.away_withoutGate), stringResource(R.string.away_withoutGateWhy))
            T(stringResource(R.string.away_nothingElse))
            Problem(err)
            Btn(stringResource(R.string.away_make), primary = true, enabled = !busy) { act { app.api!!.awayStart(e.domain, e.host, e.gate); st = null; to("making") } }
        }
        "making" -> {
            LaunchedEffect(Unit) {
                while (true) {
                    runCatching { app.api!!.away() }.getOrNull()?.let { st = it }
                    if (st?.job?.done == true || st?.job?.problem != null) break
                    delay(1000)
                }
            }
            val job = st?.job
            // The setup itself worked; only the first connection is late.
            val late = job?.problem != null && job.step == "connect"
            val failed = job?.problem != null && !late
            Card(stringResource(when { job?.done == true -> R.string.away_allSet; failed -> R.string.away_failed; else -> R.string.away_making }), close) {
                Count(3, 4)
                Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite }, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    awayProgress(job, e.gate).forEach { (s, m) ->
                        Row {
                            T(
                                when (m) { AwayMark.Done -> "✓"; AwayMark.Now -> "…"; AwayMark.Failed -> "✗"; AwayMark.Waiting -> "–" }, 14.sp, FontWeight.Bold,
                                when (m) { AwayMark.Done -> Good; AwayMark.Failed -> Bad; else -> P.pal.muted.color() }, Modifier.width(24.dp),
                            )
                            T(when (s) { "tunnel" -> stringResource(R.string.away_tunnel); "gate" -> stringResource(R.string.away_gate); "address" -> e.host; else -> stringResource(R.string.away_connecting) }, 14.sp, FontWeight.SemiBold)
                        }
                    }
                }
                Problem(job?.problem.orEmpty())
                if (failed) {
                    Muted(stringResource(R.string.away_takenBack))
                    Btn(stringResource(R.string.away_tryAgain), primary = true) { to("list") }
                }
                if (job?.done == true || late) Btn(stringResource(R.string.away_testIt), primary = true) { to("test"); test() }
            }
        }
        "test" -> {
            val good = rows?.isNotEmpty() == true && rows!!.all { it.ok == true }
            Card(stringResource(when { busy -> R.string.test_running; good -> R.string.test_works; else -> R.string.test_problem }), close) {
                Count(4, 4)
                Muted(stringResource(if (busy) R.string.away_testLong else R.string.away_testHow))
                Problem(err)
                rows?.let { TestRows(it) }
                if (!busy) {
                    Btn(stringResource(R.string.test_again), primary = !good) { test() }
                    Btn(stringResource(if (good) R.string.link_continue else R.string.away_later), primary = good) { to("clean") }
                }
            }
        }
        else -> Card(stringResource(R.string.away_deleteToken), { end(onDone) }) {
            Count(4, 4)
            T(stringResource(R.string.away_deleteTokenWhy))
            if (e.gate) Muted(stringResource(R.string.away_keepsSmall), 12.sp)
            Btn(stringResource(R.string.away_openTokens), primary = true) { browse(ctx, g.links.tokens) }
            Btn(stringResource(R.string.away_deleted)) { end(onDone) }
            Btn(stringResource(R.string.away_deleteLater)) { end(onDone) }
        }
    }
}
