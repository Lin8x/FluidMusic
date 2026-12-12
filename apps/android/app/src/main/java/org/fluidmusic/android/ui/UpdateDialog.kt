package org.fluidmusic.android.ui

import android.content.Intent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.BuildConfig
import org.fluidmusic.android.FluidApp
import org.fluidmusic.android.data.AutoCheck
import org.fluidmusic.android.data.SourceKind
import org.fluidmusic.android.data.Updater

/**
 * Like FluidMessages: when a new version is out, this asks once (Later or
 * Update). Update downloads it, checks its signature and hands it to Android to
 * install, in one go. It also does the daily check while the app is open.
 */
@Composable
fun UpdateDialog() {
    val ctx = LocalContext.current
    val u = (ctx.applicationContext as FluidApp).updater
    val scope = rememberCoroutineScope()
    var going by remember { mutableStateOf(false) }
    val direct = u.source.kind == SourceKind.Direct
    LaunchedEffect(Unit) {
        val due = u.auto != AutoCheck.Manual && System.currentTimeMillis() - u.lastChecked > u.auto.days * 24 * 3600_000L
        if (direct && due && u.state is Updater.State.Idle) runCatching { u.check() }
    }
    val st = u.state
    val release = when (st) {
        is Updater.State.Available -> st.release
        is Updater.State.Ready -> st.release
        else -> null
    }
    val show = going || (release != null && u.asked != release.version)
    if (!show) return
    val later = {
        release?.let { u.markAsked(it.version) }
        going = false
    }
    val update: () -> Unit = {
        val r = release
        if (r != null) {
            going = true
            u.markAsked(r.version)
            scope.launch {
                if (u.state !is Updater.State.Ready) u.getUpdate(r)
                if (u.state is Updater.State.Ready) u.install(r)
            }
        }
    }
    val title = when {
        u.needsInstallPermission -> "Allow FluidMusic to install updates"
        st is Updater.State.Getting -> "Updating FluidMusic"
        st is Updater.State.Failed -> "Couldn't update"
        going && st is Updater.State.Ready -> "Ready to install"
        else -> "Update available"
    }
    val canSelf = direct && u.canVerify && release?.downloadable == true
    AlertDialog(
        onDismissRequest = { if (st !is Updater.State.Getting) later() },
        title = { Text(title) },
        text = {
            Column {
                when {
                    u.needsInstallPermission -> Muted("Android asks once. Turn on “Allow from this source” for FluidMusic, come back, then press Install.")
                    st is Updater.State.Getting -> {
                        Muted("Backing up your data, downloading ${release?.version ?: "the update"} and checking its signature. Keep listening, the music won't stop.")
                        LinearProgressIndicator(Modifier.fillMaxWidth().padding(top = 14.dp).height(4.dp))
                    }
                    st is Updater.State.Failed -> Muted(st.message)
                    going && st is Updater.State.Ready -> Muted("The signature checks out. Android asks you to confirm, then FluidMusic opens again where you left off.")
                    release != null -> {
                        Muted("FluidMusic ${release.version} is out. You have ${BuildConfig.VERSION_NAME}.")
                        val notes = release.notes.lines().map { it.trimStart('-', '*', '#', ' ').trim() }.filter { it.isNotEmpty() }.take(3)
                        if (notes.isNotEmpty()) {
                            T("What's new", 14.sp, modifier = Modifier.padding(top = 12.dp, bottom = 4.dp))
                            notes.forEach { Muted(it, 13.sp) }
                        }
                        if (!direct) Muted("Updates come from where you installed FluidMusic.", 12.sp, Modifier.padding(top = 10.dp))
                    }
                }
            }
        },
        confirmButton = {
            when {
                u.needsInstallPermission -> TextButton(onClick = { ctx.startActivity(u.installPermissionIntent().addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }) { Text("Open settings") }
                st is Updater.State.Getting -> {}
                going && st is Updater.State.Ready -> TextButton(onClick = { scope.launch { u.install(st.release) } }) { Text("Install") }
                !direct -> TextButton(onClick = { u.openStore(); later() }) { Text("Open") }
                canSelf && st !is Updater.State.Failed -> TextButton(onClick = update) { Text("Update") }
                else -> TextButton(onClick = later) { Text("OK") }
            }
        },
        dismissButton = { if (st !is Updater.State.Getting) TextButton(onClick = later) { Text("Later") } },
    )
}
