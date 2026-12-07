package org.fluidmusic.android.ui

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import org.fluidmusic.android.R
import org.fluidmusic.android.data.LanFinder
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.fluidmusic.android.data.Api
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.PROFILE_COLORS
import org.fluidmusic.android.data.ServerConn
import org.fluidmusic.android.data.Sync
import org.fluidmusic.android.data.normaliseUrl
import org.fluidmusic.android.data.validToken
import org.fluidmusic.vault.VaultException
import org.fluidmusic.vault.validateSecret
import java.io.ByteArrayOutputStream

@Composable
fun SetupBackdrop(content: @Composable () -> Unit) {
    val pal = P.pal
    Box(
        Modifier.fillMaxSize().background(pal.bg.color())
            .background(Brush.radialGradient(listOf(pal.accent.color().copy(alpha = .3f), Color.Transparent), radius = 1400f)),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()).widthIn(max = 460.dp).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) { content() }
    }
}

/** Reads an image and shrinks it to a 256 px square JPEG data URL. */
fun photoFromUri(ctx: android.content.Context, uri: Uri): String? = runCatching {
    val src = ImageDecoder.createSource(ctx.contentResolver, uri)
    val bmp = ImageDecoder.decodeBitmap(src) { d, info, _ ->
        val s = minOf(info.size.width, info.size.height)
        d.setTargetSampleSize(maxOf(1, s / 512))
        d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    }
    val side = minOf(bmp.width, bmp.height)
    val sq = Bitmap.createBitmap(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side)
    val small = Bitmap.createScaledBitmap(sq, 256, 256, true)
    val out = ByteArrayOutputStream()
    small.compress(Bitmap.CompressFormat.JPEG, 85, out)
    "data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
}.getOrNull()

/** Built-in profile pictures for TV: a symbol on a gradient, all drawn here. */
val TV_PICTURES: List<Triple<String, Int, Int>> = listOf(
    Triple("♪", 0xFF5E5CE6.toInt(), 0xFF2A1F7A.toInt()),
    Triple("♫", 0xFFFF2D55.toInt(), 0xFF7A1030.toInt()),
    Triple("★", 0xFFFF9F0A.toInt(), 0xFF8A3B00.toInt()),
    Triple("♥", 0xFFFF375F.toInt(), 0xFF5E0A2A.toInt()),
    Triple("☀", 0xFFFFD60A.toInt(), 0xFFB25000.toInt()),
    Triple("☾", 0xFF0A84FF.toInt(), 0xFF0A1F5E.toInt()),
    Triple("✿", 0xFF30D158.toInt(), 0xFF0B4D2A.toInt()),
    Triple("⚡", 0xFF64D2FF.toInt(), 0xFF5E2AE6.toInt()),
)

/** Draws a built-in picture as a 256 px square JPEG data URL (the same format as a photo). */
fun tvPicture(i: Int): String {
    val (glyph, top, bottom) = TV_PICTURES[i]
    val bmp = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888)
    val c = android.graphics.Canvas(bmp)
    val bg = android.graphics.Paint().apply { shader = android.graphics.LinearGradient(0f, 0f, 256f, 256f, top, bottom, android.graphics.Shader.TileMode.CLAMP) }
    c.drawRect(0f, 0f, 256f, 256f, bg)
    val fg = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
        color = android.graphics.Color.WHITE
        textSize = 140f
        textAlign = android.graphics.Paint.Align.CENTER
    }
    val y = 128f - (fg.descent() + fg.ascent()) / 2
    c.drawText(glyph, 128f, y, fg)
    val out = ByteArrayOutputStream()
    bmp.compress(Bitmap.CompressFormat.JPEG, 90, out)
    return "data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
}

@Composable
private fun TvPictures(has: Boolean, onPhoto: (String?) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        T("Picture", 14.sp, FontWeight.SemiBold)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            TV_PICTURES.forEachIndexed { i, (glyph, top, bottom) ->
                Box(
                    Modifier.size(56.dp).tappable(CircleShape) { onPhoto(tvPicture(i)) }
                        .background(Brush.linearGradient(listOf(Color(top), Color(bottom))), CircleShape),
                    contentAlignment = Alignment.Center,
                ) { T(glyph, 26.sp, color = Color.White) }
            }
        }
        if (has) Btn("No picture") { onPhoto(null) }
    }
}

@Composable
fun PhotoPicker(has: Boolean, onPhoto: (String?) -> Unit) {
    val ctx = LocalContext.current
    val app = LocalApp.current
    // On TV there's usually no photo library: pick one of the built-in pictures.
    if (LocalTv.current) return TvPictures(has, onPhoto)
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) photoFromUri(ctx, uri)?.let(onPhoto) ?: app.showToast("That image could not be opened")
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Btn(if (has) "Change photo" else "Add a photo") { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
        if (has) Btn("Remove photo") { onPhoto(null) }
    }
}

@Composable
fun ColorSwatches(value: String, onPick: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PROFILE_COLORS.forEach { c ->
            Box(
                Modifier.size(34.dp).tappable(CircleShape) { onPick(c) }.background(c.color(), CircleShape)
                    .then(if (c == value) Modifier.border(3.dp, P.pal.ink.color(), CircleShape) else Modifier),
            )
        }
    }
}

@Composable
fun Setup(first: Boolean, sync: Sync, onCancel: (() -> Unit)?) {
    val app = LocalApp.current
    val device = if (LocalTv.current) "TV" else "device"
    var step by remember { mutableStateOf("name") }
    var name by remember { mutableStateOf("") }
    var color by remember { mutableStateOf(PROFILE_COLORS[0]) }
    var photo by remember { mutableStateOf<String?>(null) }
    var kind by remember { mutableStateOf("pin") }
    var secret by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    val title = if (first) "Welcome to FluidMusic" else "Add a profile"
    if (step == "link") return LinkFromDevice(sync) { step = "name" }
    SetupBackdrop {
        Avatar(null, 84.dp, name.ifEmpty { "?" }, color, photo)
        T(title, 28.sp, FontWeight.ExtraBold, align = TextAlign.Center)
        if (step == "name") {
            Muted(
                "What should we call you? Each person who uses this $device gets their own profile, with their own likes, settings and PIN.",
                14.sp, align = TextAlign.Center,
            )
            if (LocalTv.current) TvTextField(name, { name = it.take(40) }, "Your name")
            else Field(name, { name = it.take(40) }, "Your name", center = true, big = true)
            ColorSwatches(color) { color = it }
            PhotoPicker(photo != null) { photo = it }
            if (err.isNotEmpty()) T(err, color = Color(0xFFFF6961))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (onCancel != null) Btn("Cancel", onClick = onCancel)
                Btn("Continue", primary = true) {
                    err = when {
                        name.isBlank() -> "Type a name first"
                        app.profiles.any { it.name.equals(name.trim(), true) } -> "Someone on this device already uses that name"
                        else -> ""
                    }
                    if (err.isEmpty()) step = "pin"
                }
            }
            Muted("Your name stays on this device and your own servers. FluidMusic has no accounts with us.", 12.sp, align = TextAlign.Center)
            Box(Modifier.tappable { step = "link" }.padding(8.dp)) {
                T("Already use FluidMusic on another device? Get your profile from it", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color(), align = TextAlign.Center)
            }
        } else {
            T("Add a PIN or password?", 17.sp, FontWeight.Bold)
            Muted(
                "A PIN or password keeps this profile private. A PIN uses numbers only. A password can use letters, numbers and symbols. You can change it later in Settings.",
                14.sp, align = TextAlign.Center,
            )
            KindSeg(kind) { kind = it; secret = ""; err = "" }
            SecretField(kind, secret, { secret = it })
            if (err.isNotEmpty()) T(err, color = Color(0xFFFF6961))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Btn("Back") { step = "name" }
                Btn(if (secret.isEmpty()) "Skip for now" else "Continue", primary = true) {
                    if (secret.isNotEmpty()) {
                        val code = validateSecret(kind, secret)
                        if (code.isNotEmpty()) {
                            err = ruleText(code)
                            return@Btn
                        }
                    }
                    try {
                        app.createProfile(name.trim(), color, photo, if (secret.isEmpty()) null else kind, secret.ifEmpty { null })
                    } catch (e: VaultException) {
                        err = e.message ?: "Something went wrong"
                    }
                }
            }
        }
    }
}

@Composable
fun Picker(onAdd: () -> Unit) {
    val app = LocalApp.current
    val device = if (LocalTv.current) "TV" else "device"
    SetupBackdrop {
        T("Who's listening?", 32.sp, FontWeight.ExtraBold)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(20.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
            app.profiles.forEach { p ->
                Column(Modifier.tappable { app.choose(p.id) }.padding(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Avatar(p, 92.dp)
                    Spacer(Modifier.height(8.dp))
                    T(p.name, 15.sp, FontWeight.Bold)
                    Muted(when (p.lock) { "pin" -> "PIN"; "password" -> "Password"; else -> " " }, 12.sp)
                }
            }
            Column(Modifier.tappable { onAdd() }.padding(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.size(92.dp).background(P.pal.ctl.color(), CircleShape), contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.Add, null, tint = P.pal.ink2.color(), modifier = Modifier.size(36.dp))
                }
                Spacer(Modifier.height(8.dp))
                T("Add a profile", 15.sp, FontWeight.Bold)
                Muted(" ", 12.sp)
            }
        }
        Muted(
            "Each profile has its own lock, decoy mode, likes and settings on this $device. Add everyone who listens here. Profiles stay on this $device and your own servers.",
            12.sp, align = TextAlign.Center,
        )
    }
}

@Composable
fun LockScreen(id: String) {
    val app = LocalApp.current
    val p = app.profiles.firstOrNull { it.id == id } ?: return
    val kind = p.lock ?: return
    val kw = if (kind == "pin") "PIN" else "password"
    var secret by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf<String?>(null) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis() / 1000) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(1000)
            now = System.currentTimeMillis() / 1000
        }
    }
    val wait = (p.locked_until - now).coerceAtLeast(0)
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    val submit = {
        if (secret.isNotEmpty() && wait == 0L && !busy) {
            val typed = secret
            busy = true
            scope.launch {
                val e = app.unlock(id, typed)
                secret = ""
                busy = false
                msg = when (e) {
                    null -> null
                    is VaultException.Wrong -> if (e.waitSecs > 0uL) null else "Wrong $kw. Try again."
                    else -> null
                }
            }
        }
    }
    SetupBackdrop {
        Avatar(p, 88.dp)
        T(p.name, 22.sp, FontWeight.ExtraBold)
        T(
            if (busy) "Unlocking…" else if (wait > 0) "Too many tries. Try again in ${waitText(wait)}." else msg ?: "Enter your $kw",
            15.sp, color = P.pal.ink2.color(), align = TextAlign.Center,
        )
        SecretField(kind, secret, { secret = it }, onDone = submit)
        Muted(if (kind == "pin") "Type your PIN, then press Unlock" else "Type your password, then press Enter", 12.sp)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Btn("Switch profile") { app.unlocking = null }
            Btn("Unlock", primary = true, enabled = secret.isNotEmpty() && wait == 0L && !busy) { submit() }
        }
        FingerprintUnlock(id, enabled = wait == 0L && !busy, onMessage = { msg = it }, onBusy = { busy = it })
    }
}

fun waitText(secs: Long) = if (secs >= 60) "${(secs + 59) / 60} minute${if ((secs + 59) / 60 == 1L) "" else "s"}" else "$secs second${if (secs == 1L) "" else "s"}"

@Composable
fun Connect() {
    val app = LocalApp.current
    val scope = rememberCoroutineScope()
    var url by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val tv = LocalTv.current
    val audioPermission = if (android.os.Build.VERSION.SDK_INT >= 33) arrayOf(android.Manifest.permission.READ_MEDIA_AUDIO, android.Manifest.permission.READ_MEDIA_VIDEO)
        else arrayOf(android.Manifest.permission.READ_EXTERNAL_STORAGE)
    val askRead = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted[audioPermission[0]] == true) {
            busy = true
            scope.launch {
                try { app.useThisDevice() } catch (e: Exception) { err = e.message ?: "Couldn't start the library on this device." } finally { busy = false }
            }
        } else {
            err = app.str(org.fluidmusic.android.R.string.use_this_device_denied)
        }
    }
    SetupBackdrop {
        T("Welcome", 28.sp, FontWeight.ExtraBold, align = TextAlign.Center)
        Btn(app.str(org.fluidmusic.android.R.string.use_this_device), primary = true, enabled = !busy) { askRead.launch(audioPermission) }
        Muted(app.str(org.fluidmusic.android.R.string.use_this_device_sub), 13.sp, align = TextAlign.Center)
        T(app.str(org.fluidmusic.android.R.string.or_connect), 18.sp, FontWeight.Bold, align = TextAlign.Center)
        Muted("FluidMusic plays music from your own FluidMusic server. Enter its address and a token from the server.", 14.sp, align = TextAlign.Center)
        LanChoices(url) { url = it; err = "" }
        if (tv) TvTextField(url, { url = it }, "Server address, e.g. fluid.home.lan:8920") else Field(url, { url = it }, "fluid.home.lan:8920")
        if (tv) TvTextField(token, { token = it }, "Token (fm_…)", password = true) else Field(token, { token = it.trim() }, "Token (fm_…)", password = true)
        Muted("On a new server, the first token is in the file admin-token in the server's data folder. Make a separate token for each device in Settings › Server.", 12.sp)
        if (err.isNotEmpty()) T(err, color = Color(0xFFFF6961))
        Btn(if (busy) "Connecting…" else "Connect", enabled = !busy) {
            val u = normaliseUrl(url)
            err = when {
                u.isEmpty() -> "Enter your server's address, for example fluid.home.lan:8920."
                !validToken(token) -> "That doesn't look like a FluidMusic token. It starts with fm_."
                else -> ""
            }
            if (err.isNotEmpty()) return@Btn
            busy = true
            scope.launch {
                try {
                    val api = Api(ServerConn(u, token.trim()))
                    val h = api.health()
                    api.me()
                    app.connect(ServerConn(u, token.trim(), h.name))
                } catch (e: ApiException) {
                    err = if (e.status == 401) "The server didn't accept that token. Copy it again, or ask the server's owner for a new one."
                    else "Can't reach a FluidMusic server at that address. Check the address and that the server is running."
                } finally {
                    busy = false
                }
            }
        }
        Muted("Your server address and token stay on this device. FluidMusic has no accounts with us.", 12.sp, align = TextAlign.Center)
    }
}

@Composable
fun LinkFromDevice(sync: Sync, onCancel: () -> Unit) {
    val app = LocalApp.current
    if (app.conn == null) return Connect()
    var code by remember { mutableStateOf<String?>(null) }
    var check by remember { mutableStateOf<String?>(null) }
    var err by remember { mutableStateOf("") }
    LaunchedEffect(app.conn?.url) {
        try {
            val (c, v, wait) = sync.startLinking()
            code = c
            check = v
            wait()
        } catch (e: Exception) {
            err = "Linking stopped. Try again."
        }
    }
    SetupBackdrop {
        T("Get your profile from another device", 26.sp, FontWeight.ExtraBold, align = TextAlign.Center)
        Muted("On a device where you already use FluidMusic, open Settings › Sync, turn on sync, and type this code under “Link another device”.", 14.sp, align = TextAlign.Center)
        if (code != null) {
            Box(Modifier.background(P.pal.ctl.color(), androidx.compose.foundation.shape.RoundedCornerShape(12.dp)).padding(horizontal = 18.dp, vertical = 10.dp)) {
                T(code!!, 34.sp, FontWeight.Bold)
            }
            Muted("The other device then shows a check code. It should be:", 14.sp, align = TextAlign.Center)
            T(check ?: "", 26.sp, FontWeight.Bold)
            Muted("Waiting for the other device… The code works for 10 minutes.", 12.sp)
        } else if (err.isEmpty()) Muted("Getting a code from your server…")
        if (err.isNotEmpty()) T(err, color = Color(0xFFFF6961))
        Btn("Cancel", onClick = onCancel)
        Muted("Shown as “${sync.deviceName()}” on your other devices.", 12.sp)
    }
}

/** FluidMusic servers announcing themselves on this network, as one-tap choices for the address. */
@Composable
private fun LanChoices(current: String, pick: (String) -> Unit) {
    val ctx = LocalContext.current
    val finder = remember { LanFinder(ctx.applicationContext) }
    DisposableEffect(Unit) {
        finder.start()
        onDispose { finder.stop() }
    }
    val list = finder.found
    if (list.isEmpty()) {
        Muted(stringResource(R.string.lan_looking), 12.sp, align = TextAlign.Center)
        return
    }
    T(stringResource(R.string.lan_found), 15.sp, FontWeight.SemiBold)
    list.forEach { s ->
        val on = normaliseUrl(current) == s.url
        Row(
            Modifier.fillMaxWidth().tappable { pick(s.url) }.background(if (on) P.pal.ctl.color() else Color.Transparent).padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                T(s.name, 15.sp, FontWeight.SemiBold, maxLines = 1)
                Muted(listOfNotNull(s.url.removePrefix("http://"), s.version.takeIf { it.isNotEmpty() }?.let { stringResource(R.string.lan_version, it) }).joinToString(" · "), 12.sp, maxLines = 1)
            }
            if (on) T(stringResource(R.string.lan_chosen), 12.sp, FontWeight.SemiBold, P.pal.accentInk.color())
        }
    }
    Muted(stringResource(R.string.lan_hint), 12.sp, align = TextAlign.Center)
}
