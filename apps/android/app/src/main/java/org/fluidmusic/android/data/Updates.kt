package org.fluidmusic.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import java.io.File
import java.io.InputStream
import java.security.MessageDigest

// The pure parts of in-app updates: choosing a release, mapping how the app
// was installed, the diagnostics text, certificate fingerprints and the
// pre-update snapshot of the app's data. No Android APIs here, so all of it
// runs in JVM unit tests. Updater.kt does the network, installing and UI state.

const val RELEASES_URL = "https://api.github.com/repos/Lin8x/FluidMusic/releases?per_page=20"
const val APK_NAME = "FluidMusic.apk"
const val SUMS_NAME = "SHA256SUMS"
const val SIG_NAME = "SHA256SUMS.sig"

@Serializable
internal data class GhAsset(val name: String = "", val browser_download_url: String = "")

@Serializable
internal data class GhRelease(
    val tag_name: String = "",
    val body: String? = null,
    val draft: Boolean = false,
    val prerelease: Boolean = false,
    val html_url: String = "",
    val assets: List<GhAsset> = emptyList(),
)

/** A release worth offering, with the download links the app needs (HTTPS only). */
@Serializable
data class Release(
    val tag: String,
    val notes: String,
    val prerelease: Boolean,
    val page: String,
    val apk: String?,
    val sums: String?,
    val sig: String?,
) {
    /** The version without a leading "v" (for display). */
    val version get() = tag.removePrefix("v").removePrefix("V")

    /** Whether everything the direct install needs is attached. */
    val downloadable get() = apk != null && sums != null && sig != null
}

private fun https(url: String?) = url?.takeIf { it.startsWith("https://") }

/**
 * Picks the newest release in GitHub's release list (JSON) that is newer than
 * [current]. Drafts are skipped; pre-releases only count when [beta] is on.
 * [isNewer] is the vault's semver compare (`releaseIsNewer`). Throws on JSON
 * that isn't a release list.
 */
fun pickRelease(releasesJson: String, current: String, beta: Boolean, isNewer: (String, String) -> Boolean): Release? {
    val all = json.decodeFromString(ListSerializer(GhRelease.serializer()), releasesJson)
    var best: GhRelease? = null
    for (r in all) {
        if (r.draft || r.tag_name.isBlank() || (r.prerelease && !beta)) continue
        if (!isNewer(current, r.tag_name)) continue
        if (best == null || isNewer(best.tag_name, r.tag_name)) best = r
    }
    val b = best ?: return null
    fun asset(name: String) = https(b.assets.firstOrNull { it.name == name }?.browser_download_url)
    return Release(
        tag = b.tag_name,
        notes = b.body?.trim().orEmpty(),
        prerelease = b.prerelease,
        page = https(b.html_url) ?: "https://github.com/Lin8x/FluidMusic/releases",
        apk = asset(APK_NAME),
        sums = asset(SUMS_NAME),
        sig = asset(SIG_NAME),
    )
}

// ---------- how the app was installed ----------

enum class SourceKind { FDroid, Obtainium, Play, Direct }

/** Where updates come from, and the installer's package (to open it). */
data class InstallSource(val kind: SourceKind, val pkg: String?)

val FDROID_CLIENTS = setOf("org.fdroid.fdroid", "org.fdroid.basic", "com.looker.droidify", "com.machiav3lli.fdroid", "in.sunilpaulmathew.izzyondroid")
val OBTAINIUM = setOf("dev.imranr.obtainium", "dev.imranr.obtainium.fdroid")
const val PLAY_STORE = "com.android.vending"

/** Maps the installing package to where updates come from. Anything else (an APK, adb, a browser) updates in the app. */
fun installSourceOf(installer: String?): InstallSource = when (installer) {
    in FDROID_CLIENTS -> InstallSource(SourceKind.FDroid, installer)
    in OBTAINIUM -> InstallSource(SourceKind.Obtainium, installer)
    PLAY_STORE -> InstallSource(SourceKind.Play, installer)
    else -> InstallSource(SourceKind.Direct, installer)
}

// ---------- when to check ----------

/** How long between automatic checks: once a day, while the app is open. */
const val CHECK_INTERVAL_MS = 24L * 60 * 60 * 1000

/**
 * Whether opening the app should check GitHub now. A check the person asks for
 * always runs; an automatic one runs when it's on and the last try was a day or
 * more ago (or the clock went backwards).
 */
fun checkDue(now: Long, lastAttempt: Long, auto: Boolean, manual: Boolean): Boolean =
    manual || (auto && (lastAttempt <= 0 || lastAttempt > now || now - lastAttempt >= CHECK_INTERVAL_MS))

/** Whether to pop up "Update available" for [tag]: a check the person asked for, or a release not offered before. */
fun shouldPrompt(tag: String, lastPrompted: String?, auto: Boolean, manual: Boolean): Boolean =
    manual || (auto && tag != lastPrompted)

// ---------- diagnostics ----------

/** Everything diagnostics may contain. On purpose there's no field for server addresses, tokens, names or library contents. */
data class DiagInfo(
    val appVersion: String,
    val sdk: Int,
    val device: String,
    val installer: String?,
    val autoCheck: Boolean,
    val canVerifyUpdates: Boolean,
    val serverConnected: Boolean,
)

fun diagnosticsText(d: DiagInfo): String = listOf(
    "FluidMusic ${d.appVersion} (Android)",
    "Android SDK: ${d.sdk}",
    "Device: ${d.device}",
    "Installed by: ${d.installer ?: "unknown (APK or adb)"}",
    "Check for updates automatically: ${if (d.autoCheck) "yes" else "no"}",
    "Update signatures checked: ${if (d.canVerifyUpdates) "yes" else "no"}",
    "Server connected: ${if (d.serverConnected) "yes" else "no"}",
).joinToString("\n")

// ---------- hashes and certificates ----------

private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

fun sha256Hex(input: InputStream): String {
    val md = MessageDigest.getInstance("SHA-256")
    val buf = ByteArray(64 * 1024)
    while (true) {
        val n = input.read(buf)
        if (n < 0) break
        md.update(buf, 0, n)
    }
    return hex(md.digest())
}

fun sha256Hex(f: File) = f.inputStream().use(::sha256Hex)

/** A certificate's SHA-256 the way apksigner prints it: uppercase hex pairs with colons. */
fun certFingerprint(der: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(der).joinToString(":") { "%02X".format(it) }

/** Compares fingerprints, ignoring case and colons. Empty never matches. */
fun sameFingerprint(a: String, b: String): Boolean {
    fun norm(s: String) = s.uppercase().filter { it in "0123456789ABCDEF" }
    return norm(a).length == 64 && norm(a) == norm(b)
}

// ---------- the pre-update snapshot ----------

/**
 * Before installing an update, the app copies its data into
 * `filesDir/pre-update/`: `files/` (profile records, secrets, settings files),
 * `shared_prefs/` and a `version` marker written last. On the next start
 * [recoverSnapshot] keeps or restores it.
 */
object Snapshot {
    const val DIR = "pre-update"
    private const val MARKER = "version"

    private fun ours(prefsFile: File) = prefsFile.name.endsWith(".xml") && !prefsFile.name.startsWith("androidx.work")

    fun take(filesDir: File, prefsDir: File, version: String) {
        val snap = File(filesDir, DIR)
        snap.deleteRecursively()
        val files = File(snap, "files").apply { mkdirs() }
        filesDir.listFiles()?.filter { it.name != DIR && !it.name.endsWith(".tmp") }?.forEach { it.copyRecursively(File(files, it.name), overwrite = true) }
        val prefs = File(snap, "shared_prefs").apply { mkdirs() }
        prefsDir.listFiles()?.filter(::ours)?.forEach { it.copyTo(File(prefs, it.name), overwrite = true) }
        File(snap, MARKER).writeText(version)
    }

    private fun restore(filesDir: File, prefsDir: File) {
        val snap = File(filesDir, DIR)
        File(snap, "files").listFiles()?.forEach { it.copyRecursively(File(filesDir, it.name), overwrite = true) }
        prefsDir.mkdirs()
        File(snap, "shared_prefs").listFiles()?.forEach { it.copyTo(File(prefsDir, it.name), overwrite = true) }
    }

    enum class Outcome { None, Kept, Restored, RestoreFailed }

    /**
     * Run at start, before anything reads the data. When the snapshot is from
     * this same version (the install didn't happen) or the data loads, the
     * snapshot is deleted. When the data doesn't load, the snapshot is copied
     * back; it's only deleted once the restored data loads.
     */
    fun recover(filesDir: File, prefsDir: File, current: String, loads: () -> Boolean): Outcome {
        val snap = File(filesDir, DIR)
        if (!snap.exists()) return Outcome.None
        val marker = File(snap, MARKER)
        // No marker: the copy didn't finish, and the live data was never touched.
        if (!marker.exists() || marker.readText().trim() == current || loads()) {
            snap.deleteRecursively()
            return Outcome.Kept
        }
        restore(filesDir, prefsDir)
        return if (loads()) {
            snap.deleteRecursively()
            Outcome.Restored
        } else Outcome.RestoreFailed
    }
}

/**
 * Whether the app's data files load: the profile records parse, and the sealed
 * secrets open with [open] (the Keystore box) and parse. Missing files are fine.
 */
fun dataLoads(filesDir: File, open: (ByteArray) -> ByteArray): Boolean = runCatching {
    File(filesDir, "profiles.json").takeIf { it.exists() }?.let { f ->
        json.decodeFromString(ListSerializer(String.serializer()), f.readText()).forEach { json.decodeFromString(ProfileRecord.serializer(), it) }
    }
    fun secret(name: String) = File(filesDir, name).takeIf { it.exists() }?.let { open(it.readBytes()).decodeToString() }
    secret("device-secret")
    secret("conn")?.let { json.decodeFromString(ServerConn.serializer(), it) }
    secret("servers")?.let { json.decodeFromString(ListSerializer(ServerConn.serializer()), it) }
    true
}.getOrDefault(false)
