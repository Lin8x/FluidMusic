package org.fluidmusic.android.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.os.Build
import android.text.format.DateUtils
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import org.fluidmusic.android.BuildConfig
import org.fluidmusic.android.FluidApp
import org.fluidmusic.android.R
import org.fluidmusic.android.data.AutoCheck
import org.fluidmusic.android.data.Channel
import org.fluidmusic.android.data.Release
import org.fluidmusic.android.data.SourceKind
import org.fluidmusic.android.data.UpdateMode
import org.fluidmusic.android.data.Updater
import org.fluidmusic.android.data.sameFingerprint

private val GOOD = Color(0xFF30D158)
private val WARN = Color(0xFFFFD60A)

@Composable
private fun Header(text: String) = T(text, 13.sp, FontWeight.Bold, P.pal.muted.color(), Modifier.padding(top = 22.dp, bottom = 2.dp))

/** A value shown on the right of a row ("None", "English", "Verified"). */
@Composable
private fun Value(text: String, color: Color = P.pal.ink.color()) = T(text, 14.sp, FontWeight.SemiBold, color)

/** A row whose choices sit below the title, so long choices fit on phones and TV alike. */
@Composable
private fun <E> ChoiceRow(title: String, sub: String?, options: List<Pair<E, String>>, value: E, onPick: (E) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 14.dp)) {
        T(title, 15.sp, FontWeight.SemiBold)
        if (sub != null) Muted(sub)
        Spacer(Modifier.height(8.dp))
        Row(Modifier.horizontalScroll(rememberScrollState())) {
            Seg(options.map { it.second }, options.first { it.first == value }.second) { label -> onPick(options.first { it.second == label }.first) }
        }
    }
    HorizontalDivider(color = P.pal.line.color())
}

/** About and updates: version, in-app updates, verification, privacy and diagnostics. */
@Composable
fun AboutSection() {
    val ctx = LocalContext.current
    val fluid = ctx.applicationContext as FluidApp
    val u = fluid.updater
    val app = LocalApp.current
    val tv = LocalTv.current
    val scope = rememberCoroutineScope()
    val askNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { /* if denied, this screen still shows the result */ }
    fun wantNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && !Updater.notificationsAllowed(ctx)) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
    val direct = u.source.kind == SourceKind.Direct

    // ---------- the app ----------
    val sourceText = stringResource(
        when (u.source.kind) {
            SourceKind.FDroid -> R.string.source_fdroid
            SourceKind.Obtainium -> R.string.source_obtainium
            SourceKind.Play -> R.string.source_play
            SourceKind.Direct -> R.string.source_direct
        },
    )
    SetRow(
        if (tv) stringResource(R.string.about_app_tv) else stringResource(R.string.about_app, BuildConfig.VERSION_NAME),
        stringResource(R.string.about_version, BuildConfig.VERSION_NAME, sourceText) + "\n" + stringResource(R.string.about_blurb),
    )
    var intro by androidx.compose.runtime.saveable.rememberSaveable { androidx.compose.runtime.mutableStateOf(false) }
    SetRow("Intro", "The animated tour from the first time you opened FluidMusic.") { Btn("Watch again") { intro = true } }
    if (intro) {
        androidx.compose.ui.window.Dialog(
            onDismissRequest = { intro = false },
            properties = androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
        ) { Intro { intro = false } }
    }

    // ---------- updates ----------
    Header(stringResource(R.string.updates_header))
    val st = u.state
    val last = if (u.lastChecked == 0L) stringResource(R.string.update_never_checked)
    else stringResource(R.string.update_last_checked, DateUtils.getRelativeTimeSpanString(u.lastChecked, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS).toString())
    val check = { wantNotifications(); scope.launch { u.check() }; Unit }
    val github: (Release?) -> Unit = { r -> u.openPage(r?.page ?: "https://github.com/Lin8x/FluidMusic/releases") }
    when (st) {
        Updater.State.Idle -> SetRow(stringResource(R.string.update_idle), last) { Btn(stringResource(R.string.btn_check), onClick = check) }
        Updater.State.Checking -> SetRow(stringResource(R.string.update_checking), last)
        Updater.State.None -> SetRow(stringResource(R.string.update_none), last) { Btn(stringResource(R.string.btn_check), onClick = check) }
        Updater.State.Getting -> SetRow(stringResource(R.string.update_getting), stringResource(R.string.update_how))
        is Updater.State.Available -> {
            val r = st.release
            val title = stringResource(R.string.update_available, r.version)
            when {
                !direct -> SetRow(title, last)
                !u.canVerify -> SetRow(title, stringResource(R.string.update_cant_verify)) { Btn(stringResource(R.string.btn_open_github)) { github(r) } }
                !r.downloadable -> SetRow(title, stringResource(R.string.update_no_files)) { Btn(stringResource(R.string.btn_open_github)) { github(r) } }
                else -> SetRow(title, last) { Btn(stringResource(R.string.btn_update_now), primary = true) { scope.launch { u.getUpdate(r) } } }
            }
        }
        is Updater.State.Ready -> SetRow(stringResource(R.string.update_ready), stringResource(R.string.update_ready_sub, st.release.version)) {
            Btn(stringResource(R.string.btn_install), primary = true) { scope.launch { u.install(st.release) } }
        }
        is Updater.State.Failed -> SetRow(stringResource(R.string.update_failed), st.message) {
            val r = st.release
            when {
                r != null && direct && u.downloaded(r) -> Btn(stringResource(R.string.btn_install), primary = true) { scope.launch { u.install(r) } }
                r != null -> Btn(stringResource(R.string.btn_open_github)) { github(r) }
                else -> Btn(stringResource(R.string.btn_try_again), onClick = check)
            }
        }
    }
    if (u.needsInstallPermission) SetRow(stringResource(R.string.update_allow_title), stringResource(R.string.update_allow_sub)) {
        Btn(stringResource(R.string.btn_open_settings), primary = true) {
            try {
                ctx.startActivity(u.installPermissionIntent())
            } catch (e: ActivityNotFoundException) {
                app.showToast(e.message ?: "")
            }
        }
    }
    if (!direct) {
        val openFailed = stringResource(R.string.store_open_failed)
        SetRow(
            stringResource(
                when (u.source.kind) {
                    SourceKind.FDroid -> R.string.update_from_fdroid
                    SourceKind.Obtainium -> R.string.update_from_obtainium
                    else -> R.string.update_from_play
                },
            ),
            stringResource(R.string.update_from_store_sub),
        ) { Btn(stringResource(R.string.btn_open)) { if (!u.openStore()) app.showToast(openFailed) } }
    }
    val shown = (st as? Updater.State.Available)?.release ?: (st as? Updater.State.Ready)?.release
    if (shown != null && shown.notes.isNotBlank()) {
        Column(Modifier.padding(vertical = 10.dp).widthIn(max = 760.dp)) {
            T(stringResource(R.string.update_notes, shown.version), 15.sp, FontWeight.SemiBold)
            Muted(shown.notes.take(4000), modifier = Modifier.padding(top = 4.dp))
        }
        HorizontalDivider(color = P.pal.line.color())
    }
    ChoiceRow(
        stringResource(R.string.auto_title),
        stringResource(
            when (u.auto) {
                AutoCheck.Daily -> R.string.auto_sub_daily
                AutoCheck.Weekly -> R.string.auto_sub_weekly
                AutoCheck.Manual -> R.string.auto_sub_manual
            },
        ),
        listOf(
            AutoCheck.Daily to stringResource(R.string.auto_daily),
            AutoCheck.Weekly to stringResource(R.string.auto_weekly),
            AutoCheck.Manual to stringResource(R.string.auto_manual),
        ),
        u.auto,
    ) {
        if (it != AutoCheck.Manual) wantNotifications()
        u.pickAuto(it)
    }
    if (direct) ChoiceRow(
        stringResource(R.string.mode_title),
        null,
        listOf(UpdateMode.Notify to stringResource(R.string.mode_notify), UpdateMode.Download to stringResource(R.string.mode_download)),
        u.mode,
        u::pickMode,
    )
    val betaToast = stringResource(R.string.channel_beta_toast)
    ChoiceRow(
        stringResource(R.string.channel_title),
        stringResource(R.string.channel_sub),
        listOf(Channel.Stable to stringResource(R.string.channel_stable), Channel.Beta to stringResource(R.string.channel_beta)),
        u.channel,
    ) {
        u.pickChannel(it)
        if (it == Channel.Beta) app.showToast(betaToast)
    }
    if (direct) Muted(stringResource(R.string.update_how), modifier = Modifier.padding(vertical = 10.dp))

    // ---------- verification ----------
    Header(stringResource(R.string.verification_header))
    val official = BuildConfig.OFFICIAL_CERT_SHA256
    val own = u.ownCert
    when {
        own == null -> SetRow(stringResource(R.string.verify_unknown))
        official.isEmpty() -> FingerprintRow(stringResource(R.string.verify_unset), stringResource(R.string.verify_this_build, own), null)
        sameFingerprint(own, official) -> FingerprintRow(stringResource(R.string.verify_match), own, GOOD) { Value(stringResource(R.string.verify_verified), GOOD) }
        else -> FingerprintRow(stringResource(R.string.verify_mismatch), stringResource(R.string.verify_this_build, own), WARN)
    }
    SetRow(stringResource(R.string.updates_signed), stringResource(if (u.canVerify) R.string.updates_signed_yes else R.string.updates_signed_no)) {
        Value(stringResource(if (u.canVerify) R.string.value_yes else R.string.value_no), if (u.canVerify) GOOD else WARN)
    }

    // ---------- privacy, language, diagnostics ----------
    Header(stringResource(R.string.privacy_header))
    SetRow(stringResource(R.string.analytics_title), stringResource(R.string.analytics_sub)) { Value(stringResource(R.string.analytics_value), GOOD) }
    SetRow(stringResource(R.string.language_title), stringResource(R.string.language_sub)) { Value(stringResource(R.string.language_value)) }
    val label = stringResource(R.string.diag_label)
    val copied = stringResource(R.string.diag_copied)
    SetRow(stringResource(R.string.diag_title), stringResource(R.string.diag_sub)) {
        Btn(stringResource(R.string.btn_copy)) {
            val cm = ctx.getSystemService(ClipboardManager::class.java)
            cm?.setPrimaryClip(ClipData.newPlainText(label, u.diagnostics(tv, app.conn != null)))
            app.showToast(copied)
        }
    }
}

/** A verification row: the fingerprint in monospace, coloured by [tint] in the title. */
@Composable
private fun FingerprintRow(title: String, fingerprint: String, tint: Color?, right: @Composable () -> Unit = {}) {
    Column {
        Row(Modifier.fillMaxWidth().padding(vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(end = 12.dp)) {
                T(title, 15.sp, FontWeight.SemiBold, tint ?: P.pal.ink.color())
                Text(fingerprint, color = P.pal.muted.color(), fontSize = 12.sp, fontFamily = FontFamily.Monospace)
            }
            right()
        }
        HorizontalDivider(color = P.pal.line.color())
    }
}
