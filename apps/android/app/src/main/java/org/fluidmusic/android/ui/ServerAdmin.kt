package org.fluidmusic.android.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.fluidmusic.android.R
import org.fluidmusic.android.data.FolderList
import org.fluidmusic.android.data.LibrariesInfo
import org.fluidmusic.android.data.Retention
import org.fluidmusic.android.data.TargetInfo
import java.text.DateFormat
import java.util.Date

// Settings › Server for admins: music folders (with a folder browser on the
// server), Rescan now, and backup copies of the server (/api/targets).

@Composable
private fun Field2(value: String, onChange: (String) -> Unit, label: String, password: Boolean = false) {
    if (LocalTv.current) TvTextField(value, onChange, label, password = password) else Field(value, onChange, label, password = password)
}

@Composable
private fun ErrText(text: String) {
    if (text.isNotEmpty()) T(text, 13.sp, color = Color(0xFFFF6961), modifier = Modifier.padding(top = 6.dp))
}

@Composable
fun ServerAdmin() {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var libs by remember { mutableStateOf<LibrariesInfo?>(null) }
    var rev by remember { mutableIntStateOf(0) }
    var browsing by remember { mutableStateOf(false) }
    var scanning by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    LaunchedEffect(rev, app.api) { libs = runCatching { app.api!!.libraries() }.getOrNull() }
    val scanDone = stringResource(R.string.server_rescan_done)
    val scanFailed = stringResource(R.string.server_rescan_failed)
    val added = stringResource(R.string.server_folder_added)

    Spacer(Modifier.height(12.dp))
    T(stringResource(R.string.server_folders), 17.sp, FontWeight.Bold)
    Muted(stringResource(R.string.server_folders_sub))
    libs?.libraries?.forEach { l ->
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                T(l.path, 14.sp, FontWeight.SemiBold, maxLines = 2)
                Muted(
                    listOfNotNull(
                        pluralStringResource(R.plurals.server_songs, l.songs, l.songs),
                        if (!l.exists) stringResource(R.string.server_folder_missing) else null,
                        if (l.from_config) stringResource(R.string.server_from_config) else null,
                    ).joinToString(" · "),
                    12.sp,
                )
            }
            if (!l.from_config) Btn(stringResource(R.string.btn_remove), danger = true) {
                scope.launch {
                    err = runCatching { app.api!!.removeLibrary(l.path) }.exceptionOrNull()?.message ?: ""
                    rev++
                }
            }
        }
    }
    if (libs != null && libs!!.libraries.isEmpty()) Muted(stringResource(R.string.server_no_folders), modifier = Modifier.padding(vertical = 6.dp))
    if (libs?.watching == true) Muted(stringResource(R.string.server_watching), 12.sp)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(vertical = 8.dp)) {
        Btn(stringResource(R.string.server_add_folder)) { browsing = true }
        Btn(stringResource(if (scanning) R.string.server_rescanning else R.string.server_rescan), enabled = !scanning) {
            scanning = true
            scope.launch {
                try {
                    app.api!!.scan()
                    app.showToast(scanDone)
                    app.refreshLibrary()
                    rev++
                } catch (e: Exception) {
                    app.showToast(scanFailed)
                } finally {
                    scanning = false
                }
            }
        }
    }
    ErrText(err)
    if (browsing) FolderBrowser({ browsing = false }) { path ->
        browsing = false
        scope.launch {
            err = try {
                app.api!!.addLibrary(path)
                app.showToast(added)
                ""
            } catch (e: Exception) {
                e.message ?: ""
            }
            rev++
        }
    }
    Spacer(Modifier.height(16.dp))
    BackupCopies()
}

/** Picks a folder on the server: tap to open one, then add the one you're in. */
@Composable
internal fun FolderBrowser(onClose: () -> Unit, onPick: (String) -> Unit) {
    val app = LocalApp.current
    var path by remember { mutableStateOf<String?>(null) }
    var list by remember { mutableStateOf<FolderList?>(null) }
    var err by remember { mutableStateOf("") }
    LaunchedEffect(path) {
        err = ""
        try {
            list = app.api!!.browse(path)
        } catch (e: Exception) {
            err = e.message ?: ""
        }
    }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(stringResource(R.string.server_browse_title)) },
        text = {
            Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                val l = list
                if (l == null) Muted(stringResource(R.string.loading)) else {
                    T(l.path, 14.sp, FontWeight.SemiBold)
                    l.parent?.let { p ->
                        Box(Modifier.fillMaxWidth().tappable { path = p }.padding(10.dp)) { T("↑  " + stringResource(R.string.server_browse_up), 15.sp) }
                    }
                    if (l.folders.isEmpty()) Muted(stringResource(R.string.server_browse_empty), modifier = Modifier.padding(10.dp))
                    l.folders.forEach { f ->
                        Row(Modifier.fillMaxWidth().tappable { path = f.path }.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                            T(f.name, 15.sp, modifier = Modifier.weight(1f), maxLines = 1)
                            if (f.songs > 0) Muted(pluralStringResource(R.plurals.server_songs, f.songs, f.songs), 12.sp)
                        }
                    }
                }
                ErrText(err)
            }
        },
        confirmButton = { TextButton(onClick = { list?.path?.let(onPick) }, enabled = list != null) { Text(stringResource(R.string.server_browse_pick)) } },
        dismissButton = { TextButton(onClick = onClose) { Text(stringResource(R.string.btn_cancel)) } },
    )
}

// ---------- backup copies ----------

private data class S3Preset(val name: String, val endpoint: String, val region: String, val pathStyle: Boolean)

private val S3_PRESETS = listOf(
    S3Preset("Amazon S3", "https://s3.us-east-1.amazonaws.com", "us-east-1", false),
    S3Preset("Backblaze B2", "https://s3.us-west-004.backblazeb2.com", "us-west-004", false),
    S3Preset("Cloudflare R2", "https://ACCOUNT_ID.r2.cloudflarestorage.com", "auto", true),
    S3Preset("Wasabi", "https://s3.wasabisys.com", "us-east-1", false),
    S3Preset("MinIO", "http://minio.home.lan:9000", "us-east-1", true),
)

private val KINDS = listOf("folder", "s3", "webdav", "sftp")
private val SCHEDULES = listOf("manual", "hourly", "daily", "weekly")

@Composable
private fun kindName(k: String) = when (k) {
    "folder" -> stringResource(R.string.target_kind_folder)
    "s3" -> "S3"
    "webdav" -> "WebDAV"
    "sftp" -> "SFTP"
    else -> k
}

@Composable
private fun scheduleName(s: String) = when (s) {
    "manual" -> stringResource(R.string.target_sched_manual)
    "hourly" -> stringResource(R.string.target_sched_hourly)
    "daily" -> stringResource(R.string.target_sched_daily)
    "weekly" -> stringResource(R.string.target_sched_weekly)
    else -> s
}

/** The form's fields, from a destination's JSON (secrets come back blank). */
private fun fieldsOf(dest: JsonObject?): Map<String, String> =
    dest?.mapValues { (_, v) -> runCatching { v.jsonPrimitive.content }.getOrDefault("") } ?: emptyMap()

@Composable
private fun BackupCopies() {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<TargetInfo>?>(null) }
    var rev by remember { mutableIntStateOf(0) }
    var editing by remember { mutableStateOf<TargetInfo?>(null) }
    var adding by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<TargetInfo?>(null) }
    var running by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(rev, app.api) { list = runCatching { app.api!!.targets() }.getOrNull() }
    val fmt = remember { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT) }
    val copied = stringResource(R.string.target_copied)
    T(stringResource(R.string.target_title), 17.sp, FontWeight.Bold)
    Muted(stringResource(R.string.target_sub))
    list?.let { l -> if (l.isEmpty()) Muted(stringResource(R.string.target_none), modifier = Modifier.padding(vertical = 6.dp)) }
    list?.forEach { t ->
        Column(Modifier.fillMaxWidth().padding(vertical = 6.dp).border(1.dp, P.pal.line2.color(), RoundedCornerShape(10.dp)).padding(12.dp)) {
            T(t.name, 15.sp, FontWeight.SemiBold)
            Muted(
                listOfNotNull(
                    t.kind.ifEmpty { null }, scheduleName(t.schedule),
                    stringResource(if (t.encrypted) R.string.target_encrypted else R.string.target_not_encrypted),
                ).joinToString(" · "),
                12.sp,
            )
            Muted(
                when {
                    t.failing -> stringResource(R.string.target_failing, t.history.firstOrNull()?.note ?: "")
                    t.last_ok != null -> stringResource(R.string.target_last_ok, fmt.format(Date(t.last_ok * 1000)))
                    else -> stringResource(R.string.target_never)
                } + (t.next?.let { " · " + stringResource(R.string.target_next, fmt.format(Date(it * 1000))) } ?: ""),
                12.sp,
            )
            Spacer(Modifier.height(8.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Btn(stringResource(if (running == t.id) R.string.target_copying else R.string.target_copy_now), enabled = running == null) {
                    running = t.id
                    scope.launch {
                        try {
                            app.api!!.runTarget(t.id)
                            app.showToast(copied)
                        } catch (e: Exception) {
                            app.showToast(e.message ?: "")
                        } finally {
                            running = null
                            rev++
                        }
                    }
                }
                Btn(stringResource(R.string.btn_edit)) { editing = t; adding = false }
                Btn(stringResource(R.string.btn_delete), danger = true) { deleting = t }
            }
        }
    }
    if (editing == null && !adding) Btn(stringResource(R.string.target_add), primary = true, modifier = Modifier.padding(vertical = 8.dp)) { adding = true }
    if (adding || editing != null) TargetForm(editing, onDone = { adding = false; editing = null; rev++ }, onCancel = { adding = false; editing = null })
    deleting?.let { t ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text(stringResource(R.string.target_delete_title, t.name)) },
            text = { Text(stringResource(R.string.target_delete_sub)) },
            confirmButton = {
                TextButton(onClick = {
                    deleting = null
                    scope.launch {
                        runCatching { app.api!!.deleteTarget(t.id) }.onFailure { app.showToast(it.message ?: "") }
                        rev++
                    }
                }) { Text(stringResource(R.string.btn_delete)) }
            },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text(stringResource(R.string.btn_cancel)) } },
        )
    }
}

/** Add or edit form, one per kind. When editing, blank secrets keep the saved ones. */
@Composable
private fun TargetForm(t: TargetInfo?, onDone: () -> Unit, onCancel: () -> Unit) {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    val start = remember(t?.id) { fieldsOf(t?.dest) }
    var kind by remember(t?.id) { mutableStateOf(start["kind"]?.takeIf { it in KINDS } ?: "folder") }
    var name by remember(t?.id) { mutableStateOf(t?.name ?: "") }
    val f = remember(t?.id) { androidx.compose.runtime.mutableStateMapOf<String, String>().apply { putAll(start) } }
    var pathStyle by remember(t?.id) { mutableStateOf(t?.dest?.get("path_style")?.jsonPrimitive?.booleanOrNull ?: false) }
    var schedule by remember(t?.id) { mutableStateOf(t?.schedule?.takeIf { it in SCHEDULES } ?: "daily") }
    var ret by remember(t?.id) { mutableStateOf(t?.retention ?: Retention()) }
    var encrypt by remember(t?.id) { mutableStateOf(t?.encrypted ?: true) }
    var password by remember(t?.id) { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val testOk = stringResource(R.string.target_test_ok)
    val saved = stringResource(R.string.target_saved)
    val needPw = stringResource(R.string.target_need_password)
    val editingSecret = t != null
    fun dest(): JsonObject = buildJsonObject {
        put("kind", kind)
        fun str(k: String) = put(k, f[k]?.trim() ?: "")
        when (kind) {
            "folder" -> str("path")
            "s3" -> { str("endpoint"); str("region"); str("bucket"); str("access_key"); str("secret_key"); str("prefix"); put("path_style", pathStyle) }
            "webdav" -> { str("url"); str("username"); str("password") }
            "sftp" -> {
                str("host"); put("port", f["port"]?.trim()?.toIntOrNull() ?: 22); str("username"); str("password")
                str("private_key"); str("passphrase"); str("path")
                // Keep the server key it remembered.
                t?.dest?.get("fingerprint")?.jsonPrimitive?.content?.let { put("fingerprint", it) }
            }
        }
    }
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp).border(1.dp, P.pal.accent.color(), RoundedCornerShape(10.dp)).padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        T(stringResource(if (t == null) R.string.target_add else R.string.target_edit), 16.sp, FontWeight.Bold)
        Field2(name, { name = it.take(60) }, stringResource(R.string.target_name))
        val kinds = KINDS.associateWith { kindName(it) }
        if (t == null) Seg(kinds.values.toList(), kinds[kind]!!) { v -> kind = kinds.entries.first { it.value == v }.key } else Muted(kinds[kind]!!)
        val keep = if (editingSecret) stringResource(R.string.target_secret_keep) else null
        when (kind) {
            "folder" -> {
                Field2(f["path"] ?: "", { f["path"] = it }, stringResource(R.string.target_folder_path))
                Muted(stringResource(R.string.target_folder_hint), 12.sp)
            }
            "s3" -> {
                Muted(stringResource(R.string.target_presets), 12.sp)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    S3_PRESETS.forEach { p -> Btn(p.name) { f["endpoint"] = p.endpoint; f["region"] = p.region; pathStyle = p.pathStyle } }
                }
                Field2(f["endpoint"] ?: "", { f["endpoint"] = it }, stringResource(R.string.target_endpoint))
                Field2(f["region"] ?: "", { f["region"] = it }, stringResource(R.string.target_region))
                Field2(f["bucket"] ?: "", { f["bucket"] = it }, stringResource(R.string.target_bucket))
                Field2(f["prefix"] ?: "", { f["prefix"] = it }, stringResource(R.string.target_prefix))
                Field2(f["access_key"] ?: "", { f["access_key"] = it }, stringResource(R.string.target_access_key))
                Field2(f["secret_key"] ?: "", { f["secret_key"] = it }, keep ?: stringResource(R.string.target_secret_key), password = true)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    T(stringResource(R.string.target_path_style), 14.sp, modifier = Modifier.weight(1f))
                    Toggle(pathStyle, stringResource(R.string.target_path_style)) { pathStyle = !pathStyle }
                }
            }
            "webdav" -> {
                Field2(f["url"] ?: "", { f["url"] = it }, stringResource(R.string.target_url))
                Field2(f["username"] ?: "", { f["username"] = it }, stringResource(R.string.target_username))
                Field2(f["password"] ?: "", { f["password"] = it }, keep ?: stringResource(R.string.target_password), password = true)
            }
            "sftp" -> {
                Field2(f["host"] ?: "", { f["host"] = it }, stringResource(R.string.target_host))
                Field2(f["port"] ?: "22", { f["port"] = it.filter(Char::isDigit).take(5) }, stringResource(R.string.target_port))
                Field2(f["username"] ?: "", { f["username"] = it }, stringResource(R.string.target_username))
                Field2(f["password"] ?: "", { f["password"] = it }, keep ?: stringResource(R.string.target_password), password = true)
                Field2(f["private_key"] ?: "", { f["private_key"] = it }, keep ?: stringResource(R.string.target_private_key), password = true)
                Field2(f["passphrase"] ?: "", { f["passphrase"] = it }, keep ?: stringResource(R.string.target_passphrase), password = true)
                Field2(f["path"] ?: "", { f["path"] = it }, stringResource(R.string.target_remote_folder))
            }
        }
        T(stringResource(R.string.target_schedule), 14.sp, FontWeight.SemiBold)
        val scheds = SCHEDULES.associateWith { scheduleName(it) }
        Seg(scheds.values.toList(), scheds[schedule]!!) { v -> schedule = scheds.entries.first { it.value == v }.key }
        T(stringResource(R.string.target_keep), 14.sp, FontWeight.SemiBold)
        Muted(stringResource(R.string.target_keep_sub), 12.sp)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Stepper(stringResource(R.string.target_keep_last), ret.last, 1) { ret = ret.copy(last = it) }
            Stepper(stringResource(R.string.target_keep_daily), ret.daily, 0) { ret = ret.copy(daily = it) }
            Stepper(stringResource(R.string.target_keep_weekly), ret.weekly, 0) { ret = ret.copy(weekly = it) }
            Stepper(stringResource(R.string.target_keep_monthly), ret.monthly, 0) { ret = ret.copy(monthly = it) }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                T(stringResource(R.string.target_encrypt), 14.sp, FontWeight.SemiBold)
                Muted(stringResource(if (encrypt) R.string.target_encrypt_on else R.string.target_encrypt_off), 12.sp)
            }
            Toggle(encrypt, stringResource(R.string.target_encrypt)) { encrypt = !encrypt }
        }
        if (encrypt) Field2(password, { password = it.take(64) }, if (t?.encrypted == true) stringResource(R.string.target_password_keep) else stringResource(R.string.target_backup_password), password = true)
        ErrText(err)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Btn(stringResource(if (busy) R.string.target_testing else R.string.target_test), enabled = !busy) {
                busy = true
                err = ""
                scope.launch {
                    try {
                        // Secrets left blank while editing can't be tested here; the server tests on save.
                        app.api!!.testTarget(dest())
                        app.showToast(testOk)
                    } catch (e: Exception) {
                        err = e.message ?: ""
                    } finally {
                        busy = false
                    }
                }
            }
            Btn(stringResource(R.string.btn_save), primary = true, enabled = !busy && name.isNotBlank()) {
                if (encrypt && password.isEmpty() && t?.encrypted != true) {
                    err = needPw
                    return@Btn
                }
                busy = true
                err = ""
                scope.launch {
                    try {
                        val body = buildJsonObject {
                            put("name", name.trim())
                            put("dest", dest())
                            put("schedule", schedule)
                            putJsonObject("retention") { put("last", ret.last); put("daily", ret.daily); put("weekly", ret.weekly); put("monthly", ret.monthly) }
                            put("password", if (encrypt) password else "")
                            put("encrypt", encrypt)
                        }
                        app.api!!.saveTarget(t?.id, body)
                        app.showToast(saved)
                        onDone()
                    } catch (e: Exception) {
                        err = e.message ?: ""
                    } finally {
                        busy = false
                    }
                }
            }
            Btn(stringResource(R.string.btn_cancel), onClick = onCancel)
        }
    }
}

@Composable
private fun Stepper(label: String, value: Int, min: Int, set: (Int) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Muted(label, 13.sp, Modifier.width(70.dp))
        Btn("−") { set((value - 1).coerceAtLeast(min)) }
        T("  $value  ", 15.sp, FontWeight.Bold)
        Btn("+") { set((value + 1).coerceAtMost(365)) }
    }
}
