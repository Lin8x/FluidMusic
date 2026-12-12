package org.fluidmusic.android.data

import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings as AndroidSettings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.core.net.toUri
import androidx.work.WorkManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.fluidmusic.android.BuildConfig
import org.fluidmusic.android.FluidApp
import org.fluidmusic.android.R
import org.fluidmusic.vault.releaseCheckFile
import org.fluidmusic.vault.releaseHasKey
import org.fluidmusic.vault.releaseIsNewer
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Something went wrong; [message] is ready to show. */
class UpdateException(message: String) : Exception(message)

/**
 * In-app updates, the way FluidMessages does them: while the app is open it
 * checks GitHub about once a day (one switch turns that off). When a new
 * release is out it asks once, "Update available", with Download update or
 * Later. Download update fetches the APK, checks its signature and signing
 * certificate, backs up the app's data and hands it straight to Android's
 * package installer, which asks you to confirm. Nothing runs in the background
 * and nothing installs without that confirmation. Builds from F-Droid,
 * Obtainium or Google Play only say where their updates come from.
 */
class Updater(private val ctx: Context) {
    sealed interface State {
        data object Idle : State
        data object Checking : State
        data class Available(val release: Release) : State
        data object Getting : State
        data class Ready(val release: Release) : State
        data object None : State
        data class Failed(val message: String, val release: Release? = null) : State
    }

    private val prefs = ctx.getSharedPreferences("updates", Context.MODE_PRIVATE)
    private val dir get() = File(ctx.cacheDir, "update")
    private val scope: CoroutineScope = MainScope()

    var state by mutableStateOf<State>(State.Idle)
    var lastChecked by mutableLongStateOf(prefs.getLong("last_checked", 0))
        private set

    /** "Check automatically": once a day while the app is open. On by default. */
    var auto by mutableStateOf(prefs.getBoolean("auto_check", prefs.getString("auto", null) != "manual"))
        private set

    /** The release to ask about in the "Update available" popup, or null. */
    var prompt by mutableStateOf<Release?>(null)
        private set

    /** Set when installing needs "Install unknown apps" for FluidMusic. */
    var needsInstallPermission by mutableStateOf(false)

    /** A verified download waiting for "Install unknown apps" to be allowed. */
    private var pendingInstall: Release? = null

    val installer: String? by lazy { installerPackage(ctx) }
    val source: InstallSource by lazy { installSourceOf(installer) }

    /** Updates come from F-Droid, Obtainium or Google Play, so the app never checks or downloads them itself. */
    val managedByStore get() = source.kind != SourceKind.Direct

    /** Whether this build has the official updater key (otherwise nothing gets installed). */
    val canVerify: Boolean by lazy { runCatching { releaseHasKey() }.getOrDefault(false) }

    /** This app's signing certificate SHA-256 (apksigner style), or null if Android didn't say. */
    val ownCert: String? by lazy { signers(ownPackageInfo()).lastOrNull() }

    init {
        // Older versions checked in the background with WorkManager and posted notifications. Stop that job.
        runCatching { WorkManager.getInstance(ctx).cancelUniqueWork(OLD_WORK) }
        // A download verified earlier is ready again.
        readyRelease()?.let { state = State.Ready(it) }
    }

    fun pickAuto(on: Boolean) {
        auto = on
        prefs.edit { putBoolean("auto_check", on) }
    }

    /** The popup's Later (or dismissing it): it doesn't come back for this release unless you check yourself. */
    fun later() {
        prompt = null
    }

    /** The popup's Download update. */
    fun accept() {
        val r = prompt ?: return
        prompt = null
        scope.launch { update(r) }
    }

    // ---------- checking ----------

    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followSslRedirects(false) // never from HTTPS down to HTTP
        .build()

    private fun get(url: String): Request {
        if (!url.startsWith("https://")) throw IOException("Not HTTPS")
        return Request.Builder().url(url).header("User-Agent", "FluidMusic-Android").build()
    }

    /** Asks GitHub for the newest stable release. Only the app name goes with it. */
    suspend fun fetch(): Release? = withContext(Dispatchers.IO) {
        val body = http.newCall(get(RELEASES_URL).newBuilder().header("Accept", "application/vnd.github+json").build()).execute().use { r ->
            if (!r.isSuccessful) throw IOException("GitHub said ${r.code}")
            r.body?.string() ?: throw IOException("Empty answer")
        }
        val found = pickRelease(body, BuildConfig.VERSION_NAME, beta = false, ::releaseIsNewer)
        lastChecked = System.currentTimeMillis()
        prefs.edit { putLong("last_checked", lastChecked) }
        found
    }

    /**
     * Opening the app (and coming back to it): finishes an install that was
     * waiting for permission, then checks GitHub if a day has passed.
     */
    fun onAppOpen() {
        if (pendingInstall != null && ctx.packageManager.canRequestPackageInstalls()) {
            val r = pendingInstall!!
            pendingInstall = null
            scope.launch { install(r) }
            return
        }
        if (state == State.Checking || state == State.Getting) return
        scope.launch { check(manual = false) }
    }

    /**
     * Checks GitHub. [manual] is the "Check for updates" button: it always asks
     * and always shows the popup when there's an update. The automatic check
     * runs once a day while the app is open, and asks about each release once.
     */
    suspend fun check(manual: Boolean = true) {
        if (managedByStore) return
        val now = System.currentTimeMillis()
        if (!checkDue(now, prefs.getLong("last_attempt", 0), auto, manual)) return
        prefs.edit { putLong("last_attempt", now) }
        val before = state
        if (manual) state = State.Checking
        val found = try {
            fetch()
        } catch (e: Exception) {
            state = if (manual) State.Failed(ctx.getString(R.string.update_check_failed)) else before
            return
        }
        val ready = readyRelease()
        state = when {
            found == null -> if (manual || before is State.Idle) State.None else before
            ready != null && ready.tag == found.tag -> State.Ready(ready)
            else -> State.Available(found)
        }
        if (found != null && shouldPrompt(found.tag, prefs.getString("prompted", null), auto, manual)) {
            prefs.edit { putString("prompted", found.tag) }
            prompt = found
        }
    }

    // ---------- downloading and checking the download ----------

    private fun download(url: String, to: File, max: Long) {
        http.newCall(get(url)).execute().use { r ->
            if (!r.isSuccessful) throw IOException("Download said ${r.code}")
            val part = File(to.path + ".part")
            (r.body ?: throw IOException("Empty answer")).byteStream().use { input ->
                part.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    var total = 0L
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        total += n
                        if (total > max) throw IOException("Too big")
                        out.write(buf, 0, n)
                    }
                }
            }
            if (!part.renameTo(to)) throw IOException("Couldn't save")
        }
    }

    /** Checks the files in the update folder: the signed SHA256SUMS, then the APK's own certificate. */
    private fun verify(): File {
        if (!canVerify) throw UpdateException(ctx.getString(R.string.update_cant_verify))
        val apk = File(dir, APK_NAME)
        val reason = releaseCheckFile(File(dir, SUMS_NAME).readText(), File(dir, SIG_NAME).readText(), APK_NAME, sha256Hex(apk))
        if (reason != null) throw UpdateException(ctx.getString(R.string.update_bad_signature, reason))
        val info = archiveInfo(apk)
        val own = ownCert
        if (info == null || info.packageName != ctx.packageName || own == null || signers(info).none { sameFingerprint(it, own) }) {
            throw UpdateException(ctx.getString(R.string.update_bad_cert))
        }
        return apk
    }

    /** Downloads and checks [r]; afterwards it's ready to install. */
    suspend fun fetchUpdate(r: Release) = withContext(Dispatchers.IO) {
        if (!canVerify) throw UpdateException(ctx.getString(R.string.update_cant_verify))
        if (!r.downloadable) throw UpdateException(ctx.getString(R.string.update_no_files))
        dir.deleteRecursively()
        dir.mkdirs()
        prefs.edit { remove("ready") }
        try {
            download(r.sums!!, File(dir, SUMS_NAME), 1 shl 20)
            download(r.sig!!, File(dir, SIG_NAME), 1 shl 20)
            download(r.apk!!, File(dir, APK_NAME), 500L shl 20)
        } catch (e: IOException) {
            dir.deleteRecursively()
            throw UpdateException(ctx.getString(R.string.update_download_failed))
        }
        try {
            verify()
        } catch (e: Exception) {
            dir.deleteRecursively()
            throw e
        }
        prefs.edit { putString("ready", json.encodeToString(Release.serializer(), r)) }
    }

    private fun readyRelease(): Release? {
        val r = prefs.getString("ready", null)?.let { runCatching { json.decodeFromString(Release.serializer(), it) }.getOrNull() }
        if (r == null || !releaseIsNewerSafe(r.tag) || !File(dir, APK_NAME).exists()) {
            if (r != null) {
                prefs.edit { remove("ready") }
                dir.deleteRecursively()
            }
            return null
        }
        return r
    }

    /** Whether [r] is downloaded and was verified (so Install can be tried again). */
    fun downloaded(r: Release) = readyRelease()?.tag == r.tag

    private fun releaseIsNewerSafe(tag: String) = runCatching { releaseIsNewer(BuildConfig.VERSION_NAME, tag) }.getOrDefault(false)

    /**
     * Download update (from the popup, or the button in About and updates):
     * downloads and checks the release, then asks Android to install it.
     */
    suspend fun update(r: Release) {
        if (state == State.Getting) return
        if (!downloaded(r)) {
            state = State.Getting
            try {
                fetchUpdate(r)
            } catch (e: UpdateException) {
                state = State.Failed(e.message ?: "", r)
                return
            } catch (e: Exception) {
                state = State.Failed(ctx.getString(R.string.update_download_failed), r)
                return
            }
        }
        state = State.Ready(r)
        install(r)
    }

    // ---------- installing ----------

    /** Copies the app's data into filesDir/pre-update before an install. */
    fun backUp() = Snapshot.take(ctx.filesDir, File(ctx.applicationInfo.dataDir, "shared_prefs"), BuildConfig.VERSION_NAME)

    /** "Install": checks the download again, backs up, and asks Android to install it. */
    suspend fun install(r: Release) {
        if (!ctx.packageManager.canRequestPackageInstalls()) {
            // Android asks once. Coming back to the app (onAppOpen) carries on with the install.
            needsInstallPermission = true
            pendingInstall = r
            runCatching { ctx.startActivity(installPermissionIntent()) }
            return
        }
        needsInstallPermission = false
        try {
            withContext(Dispatchers.IO) {
                val apk = verify()
                backUp()
                val pi = ctx.packageManager.packageInstaller
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply { setAppPackageName(ctx.packageName) }
                val id = pi.createSession(params)
                pi.openSession(id).use { s ->
                    s.openWrite(APK_NAME, 0, apk.length()).use { out ->
                        apk.inputStream().use { it.copyTo(out) }
                        s.fsync(out)
                    }
                    val intent = Intent(ctx, InstallReceiver::class.java).setPackage(ctx.packageName)
                    val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
                    s.commit(PendingIntent.getBroadcast(ctx, id, intent, flags).intentSender)
                }
            }
        } catch (e: UpdateException) {
            state = State.Failed(e.message ?: "", r)
        } catch (e: Exception) {
            state = State.Failed(ctx.getString(R.string.update_install_failed, e.message ?: ""), r)
        }
    }

    fun installPermissionIntent(): Intent =
        Intent(AndroidSettings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${ctx.packageName}".toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    /** Opens F-Droid, Obtainium or Google Play on FluidMusic's page. Returns false when it couldn't. */
    fun openStore(): Boolean {
        val pkg = source.pkg ?: return false
        val pm = ctx.packageManager
        val details = Intent(Intent.ACTION_VIEW, "market://details?id=${ctx.packageName}".toUri()).setPackage(pkg)
        val intents = when (source.kind) {
            SourceKind.Obtainium -> listOfNotNull(pm.getLaunchIntentForPackage(pkg))
            SourceKind.Play -> listOf(details, Intent(Intent.ACTION_VIEW, "https://play.google.com/store/apps/details?id=${ctx.packageName}".toUri()))
            else -> listOfNotNull(details, pm.getLaunchIntentForPackage(pkg))
        }
        for (i in intents) {
            try {
                ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return true
            } catch (e: ActivityNotFoundException) {
                continue
            }
        }
        return false
    }

    fun openPage(url: String) = runCatching {
        ctx.startActivity(Intent(Intent.ACTION_VIEW, url.toUri()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }.isSuccess

    // ---------- certificates ----------

    private fun ownPackageInfo(): PackageInfo? = runCatching {
        if (Build.VERSION.SDK_INT >= 33) ctx.packageManager.getPackageInfo(ctx.packageName, PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()))
        else ctx.packageManager.getPackageInfo(ctx.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
    }.getOrNull()

    private fun archiveInfo(apk: File): PackageInfo? = runCatching {
        if (Build.VERSION.SDK_INT >= 33) ctx.packageManager.getPackageArchiveInfo(apk.path, PackageManager.PackageInfoFlags.of(PackageManager.GET_SIGNING_CERTIFICATES.toLong()))
        else ctx.packageManager.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNING_CERTIFICATES)
    }.getOrNull()

    /** Signing certificate fingerprints, oldest first (the current one is last). */
    private fun signers(info: PackageInfo?): List<String> {
        val s = info?.signingInfo ?: return emptyList()
        val certs = if (s.hasMultipleSigners()) s.apkContentsSigners else s.signingCertificateHistory
        return certs?.map { certFingerprint(it.toByteArray()) } ?: emptyList()
    }

    // ---------- diagnostics ----------

    fun diagnostics(tv: Boolean, serverConnected: Boolean) = diagnosticsText(
        DiagInfo(
            appVersion = BuildConfig.VERSION_NAME,
            sdk = Build.VERSION.SDK_INT,
            device = if (tv) "TV" else if (ctx.resources.configuration.smallestScreenWidthDp >= 600) "tablet" else "phone",
            installer = installer,
            autoCheck = auto,
            canVerifyUpdates = canVerify,
            serverConnected = serverConnected,
        ),
    )

    /** The installer said it failed (or was cancelled). */
    fun installFailed(message: String?) {
        val r = (state as? State.Ready)?.release ?: readyRelease()
        state = State.Failed(ctx.getString(R.string.update_install_failed, message ?: ""), r)
    }

    companion object {
        /** The background check older versions scheduled; cancelled at start. */
        private const val OLD_WORK = "update-check"

        fun installerPackage(ctx: Context): String? = runCatching {
            if (Build.VERSION.SDK_INT >= 30) ctx.packageManager.getInstallSourceInfo(ctx.packageName).installingPackageName
            else @Suppress("DEPRECATION") ctx.packageManager.getInstallerPackageName(ctx.packageName)
        }.getOrNull()
    }
}

/** Receives the package installer's status for an update session. */
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirm = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
                // Android's own "Do you want to update this app?" screen.
                if (confirm != null) {
                    try {
                        ctx.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    } catch (e: ActivityNotFoundException) {
                        (ctx.applicationContext as? FluidApp)?.updater?.installFailed(e.message)
                    }
                }
            }
            PackageInstaller.STATUS_SUCCESS -> Unit // Android replaces the app; its next start checks the data (Snapshot.recover).
            else -> (ctx.applicationContext as? FluidApp)?.updater?.installFailed(intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE))
        }
    }
}
