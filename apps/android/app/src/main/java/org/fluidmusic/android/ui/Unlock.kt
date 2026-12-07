package org.fluidmusic.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.R
import org.fluidmusic.android.data.Fingerprint

/**
 * "Unlock with fingerprint" in Settings › Lock (phones and tablets only).
 * Turning it on asks for the PIN or password first, checks it, then asks for
 * a fingerprint and keeps the PIN or password encrypted by the Keystore.
 */
@Composable
fun FingerprintSetting(profileId: String, kind: String, rev: Int, changed: () -> Unit) {
    val ctx = LocalContext.current
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    val available = remember { Fingerprint.available(ctx) }
    val on = remember(rev, profileId) { Fingerprint.isOn(ctx, profileId) }
    var asking by remember { mutableStateOf(false) }
    var secret by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val kw = stringResource(if (kind == "pin") R.string.kw_pin else R.string.kw_password)
    val title = stringResource(R.string.fp_prompt_title)
    val enableSub = stringResource(R.string.fp_prompt_enable)
    val cancel = stringResource(R.string.btn_cancel)
    val wrong = stringResource(R.string.fp_wrong, kw)
    val failed = stringResource(R.string.fp_failed)
    val turnedOn = stringResource(R.string.fp_on)
    val turnedOff = stringResource(R.string.fp_off)
    Spacer(Modifier.height(10.dp))
    SetRow(
        stringResource(R.string.fp_title),
        if (available) stringResource(R.string.fp_sub) else stringResource(R.string.fp_unavailable),
    ) {
        Toggle(on || asking, stringResource(R.string.fp_title)) {
            when {
                on -> {
                    Fingerprint.forget(ctx, profileId)
                    changed()
                    app.showToast(turnedOff)
                }
                asking -> asking = false
                available -> {
                    asking = true
                    secret = ""
                    err = ""
                }
            }
        }
    }
    if (asking && !on) {
        Column(Modifier.padding(vertical = 8.dp)) {
            T(stringResource(R.string.fp_confirm, kw), 14.sp, FontWeight.SemiBold)
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                val go = {
                    if (secret.isNotEmpty() && !busy) {
                        busy = true
                        val typed = secret
                        scope.launch {
                            val ok = app.checkNormalSecret(typed)
                            secret = ""
                            if (!ok) {
                                busy = false
                                err = wrong
                                return@launch
                            }
                            Fingerprint.enable(ctx, profileId, typed, title, enableSub, cancel) { r ->
                                busy = false
                                when (r) {
                                    Fingerprint.Result.Ok -> {
                                        asking = false
                                        err = ""
                                        changed()
                                        app.showToast(turnedOn)
                                    }
                                    Fingerprint.Result.Cancelled -> err = ""
                                    else -> err = failed
                                }
                            }
                        }
                    }
                }
                SecretField(kind, secret, { secret = it }, onDone = { go() })
                Btn(stringResource(R.string.btn_continue), primary = true, enabled = secret.isNotEmpty() && !busy) { go() }
            }
            if (err.isNotEmpty()) T(err, 13.sp, color = Color(0xFFFF6961), modifier = Modifier.padding(top = 6.dp))
        }
    }
}

/**
 * The fingerprint button on the lock screen. It asks once when the screen
 * opens; on success it unlocks with the normal vault call, into the normal
 * mode only.
 */
@Composable
fun FingerprintUnlock(profileId: String, enabled: Boolean, onMessage: (String?) -> Unit, onBusy: (Boolean) -> Unit) {
    val ctx = LocalContext.current
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    if (LocalTv.current || !Fingerprint.isOn(ctx, profileId)) return
    val title = stringResource(R.string.fp_prompt_title)
    val sub = stringResource(R.string.fp_prompt_unlock)
    val cancel = stringResource(R.string.fp_use_secret)
    val changed = stringResource(R.string.fp_invalidated)
    val stale = stringResource(R.string.fp_stale)
    val failed = stringResource(R.string.fp_failed)
    val ask = {
        Fingerprint.unlock(ctx, profileId, title, sub, cancel) { secret, r ->
            when {
                secret != null -> {
                    onBusy(true)
                    scope.launch {
                        val ok = app.unlockNormal(profileId, secret)
                        onBusy(false)
                        if (!ok) {
                            // The PIN or password changed somewhere else: this copy is useless.
                            Fingerprint.forget(ctx, profileId)
                            onMessage(stale)
                        }
                    }
                }
                r == Fingerprint.Result.Invalidated -> onMessage(changed)
                r is Fingerprint.Result.Failed -> onMessage(failed)
                else -> {}
            }
        }
    }
    LaunchedEffect(profileId) { if (enabled) ask() }
    Btn(stringResource(R.string.fp_button), enabled = enabled) { ask() }
}
