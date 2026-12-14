package org.fluidmusic.android.ui

import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Checkbox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.fluidmusic.android.R
import org.fluidmusic.android.data.ImportResult
import org.fluidmusic.android.data.SecureBox
import org.fluidmusic.android.data.applyImport
import org.fluidmusic.android.data.importRequest
import org.fluidmusic.android.data.isLink
import org.fluidmusic.android.data.matched
import org.fluidmusic.android.playback.Playback

private const val MAX_IMPORT = 64L * 1024 * 1024

/**
 * Settings › Import: pick an export from another service with the system
 * file picker; the server matches it to your library (nothing is stored
 * there), you check the matches, then the playlists and likes are made in
 * this profile. Never in decoy mode.
 */
@Composable
fun ImportSection() {
    val app = LocalApp.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    var result by remember { mutableStateOf<ImportResult?>(null) }
    var chosen by remember { mutableStateOf(setOf<Int>()) }
    var withLikes by remember { mutableStateOf(true) }
    var link by remember { mutableStateOf("") }
    val tooBig = stringResource(R.string.import_too_big)
    val unreadable = stringResource(R.string.import_unreadable)
    val noPicker = stringResource(R.string.import_no_picker)
    if (app.inDecoy || app.active?.preview == true) return Muted(stringResource(R.string.import_decoy))

    fun read(uri: Uri) {
        busy = true
        err = ""
        result = null
        scope.launch {
            try {
                val (name, text) = withContext(Dispatchers.IO) {
                    val cr = ctx.contentResolver
                    var name = "import"
                    var size = -1L
                    cr.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                        if (c.moveToFirst()) {
                            c.getString(0)?.let { name = it }
                            if (!c.isNull(1)) size = c.getLong(1)
                        }
                    }
                    if (size > MAX_IMPORT) throw IllegalStateException(tooBig)
                    val bytes = cr.openInputStream(uri)?.use { input ->
                        val out = java.io.ByteArrayOutputStream()
                        val buf = ByteArray(64 * 1024)
                        while (out.size() <= MAX_IMPORT) {
                            val n = input.read(buf)
                            if (n < 0) break
                            out.write(buf, 0, n)
                        }
                        out.toByteArray()
                    } ?: throw IllegalStateException(unreadable)
                    if (bytes.size > MAX_IMPORT) throw IllegalStateException(tooBig)
                    name to bytes.decodeToString()
                }
                val r = app.api!!.import(name, text)
                result = r
                chosen = r.playlists.indices.filter { matched(r.playlists[it].items) > 0 }.toSet()
                withLikes = matched(r.likes) > 0
            } catch (e: Exception) {
                err = e.message ?: unreadable
            } finally {
                busy = false
            }
        }
    }

    // A playlist or album link, read by the Playlist links plugin on your server.
    fun fromLink() {
        busy = true
        err = ""
        result = null
        scope.launch {
            try {
                val r = app.api!!.pluginImport(app.settings.importRequest(link))
                Playback.discovery?.log(r.lookups)
                result = r
                chosen = r.playlists.indices.filter { matched(r.playlists[it].items) > 0 }.toSet()
                withLikes = false
            } catch (e: Exception) {
                err = e.message ?: unreadable
            } finally {
                busy = false
            }
        }
    }

    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> if (uri != null) read(uri) }
    SetRow(stringResource(R.string.import_title), stringResource(R.string.import_sub)) {
        Btn(stringResource(if (busy) R.string.import_reading else R.string.import_choose), primary = true, enabled = !busy) {
            runCatching { pick.launch(arrayOf("*/*")) }.onFailure { err = noPicker }
        }
    }
    Muted(stringResource(R.string.import_formats), 12.sp, Modifier.padding(top = 6.dp))
    Column(Modifier.fillMaxWidth().padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        T(stringResource(R.string.import_link_title), 15.sp, FontWeight.SemiBold)
        Muted(stringResource(R.string.import_link_sub), 12.sp)
        if (LocalTv.current) TvTextField(link, { link = it.trim().take(600) }, "https://")
        else Field(link, { link = it.trim().take(600) }, "https://")
        Btn(stringResource(if (busy) R.string.import_reading else R.string.import_link_go), enabled = !busy && isLink(link)) { fromLink() }
    }
    if (err.isNotEmpty()) T(err, 13.sp, color = androidx.compose.ui.graphics.Color(0xFFFF6961), modifier = Modifier.padding(top = 6.dp))
    val r = result ?: return
    Column(Modifier.fillMaxWidth().padding(vertical = 12.dp).border(1.dp, P.pal.accent.color(), RoundedCornerShape(10.dp)).padding(14.dp)) {
        T(stringResource(R.string.import_preview, r.format), 15.sp, FontWeight.Bold)
        Muted(stringResource(R.string.import_preview_sub), 12.sp)
        Spacer(Modifier.height(8.dp))
        r.playlists.forEachIndexed { i, p ->
            val n = matched(p.items)
            Row(
                Modifier.fillMaxWidth().tappable { if (n > 0) chosen = if (i in chosen) chosen - i else chosen + i }.padding(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Checkbox(i in chosen, onCheckedChange = null, enabled = n > 0)
                Column(Modifier.weight(1f)) {
                    T(p.name, 14.sp, FontWeight.SemiBold, maxLines = 1)
                    Muted(stringResource(R.string.import_found, n, p.items.size), 12.sp)
                    // A few songs that weren't found, so you know what's missing.
                    val missing = p.items.filter { it.track_id == null }.take(3).map { listOfNotNull(it.title, it.artist).joinToString(" – ") }
                    if (missing.isNotEmpty()) Muted(stringResource(R.string.import_missing, missing.joinToString(", ")), 12.sp, maxLines = 2)
                }
            }
        }
        if (r.likes.isNotEmpty()) {
            val n = matched(r.likes)
            Row(Modifier.fillMaxWidth().tappable { if (n > 0) withLikes = !withLikes }.padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                Checkbox(withLikes, onCheckedChange = null, enabled = n > 0)
                Column(Modifier.weight(1f)) {
                    T(stringResource(R.string.import_likes), 14.sp, FontWeight.SemiBold)
                    Muted(stringResource(R.string.import_found, n, r.likes.size), 12.sp)
                }
            }
        }
        if (r.playlists.isEmpty() && r.likes.isEmpty()) Muted(stringResource(R.string.import_empty))
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            val done = stringResource(R.string.import_done_pattern)
            Btn(stringResource(R.string.import_apply), primary = true, enabled = chosen.isNotEmpty() || (withLikes && matched(r.likes) > 0)) {
                var out: org.fluidmusic.android.data.ImportOutcome? = null
                app.update { d ->
                    applyImport(d, r, app.serverKey, chosen, withLikes) { SecureBox.randomBytes(8).joinToString("") { "%02x".format(it) } }.also { out = it }.data
                }
                out?.let { app.showToast(done.format(it.playlists, it.songs, it.likes)) }
                result = null
            }
            Btn(stringResource(R.string.btn_cancel)) { result = null }
        }
    }
}
