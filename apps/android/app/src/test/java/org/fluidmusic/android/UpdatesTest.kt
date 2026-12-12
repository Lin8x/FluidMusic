package org.fluidmusic.android

import org.fluidmusic.android.data.DiagInfo
import org.fluidmusic.android.data.SourceKind
import org.fluidmusic.android.data.Snapshot
import org.fluidmusic.android.data.CHECK_INTERVAL_MS
import org.fluidmusic.android.data.certFingerprint
import org.fluidmusic.android.data.checkDue
import org.fluidmusic.android.data.dataLoads
import org.fluidmusic.android.data.diagnosticsText
import org.fluidmusic.android.data.installSourceOf
import org.fluidmusic.android.data.pickRelease
import org.fluidmusic.android.data.sameFingerprint
import org.fluidmusic.android.data.sha256Hex
import org.fluidmusic.android.data.shouldPrompt
import org.fluidmusic.vault.releaseIsNewer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** In-app updates: choosing a release, install sources, diagnostics and the pre-update snapshot. Made-up data only. */
class UpdatesTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun fixture(name: String) = javaClass.getResource("/updates/$name")!!.readText()

    private fun pick(name: String, current: String, beta: Boolean) = pickRelease(fixture(name), current, beta, ::releaseIsNewer)

    @Test
    fun stableSkipsDraftsAndPreReleases() {
        val r = pick("releases.json", "0.1.0", beta = false)!!
        assertEquals("v0.2.0", r.tag)
        assertEquals("0.2.0", r.version)
        assertFalse(r.prerelease)
        assertTrue(r.notes.startsWith("- Gapless playback"))
        assertEquals("https://github.com/Lin8x/FluidMusic/releases/download/v0.2.0/FluidMusic.apk", r.apk)
        assertEquals("https://github.com/Lin8x/FluidMusic/releases/download/v0.2.0/SHA256SUMS", r.sums)
        assertEquals("https://github.com/Lin8x/FluidMusic/releases/download/v0.2.0/SHA256SUMS.sig", r.sig)
        assertEquals("https://github.com/Lin8x/FluidMusic/releases/tag/v0.2.0", r.page)
        assertTrue(r.downloadable)
    }

    @Test
    fun betaAlsoTakesPreReleasesButNeverDrafts() {
        val r = pick("releases.json", "0.1.0", beta = true)!!
        assertEquals("v0.3.0-beta.1", r.tag)
        assertTrue(r.prerelease)
        // A release beats its own betas.
        assertEquals("v0.2.0", pick("releases.json", "0.2.0-beta.1", beta = false)!!.tag)
        assertEquals("v0.3.0-beta.1", pick("releases.json", "0.2.0-beta.1", beta = true)!!.tag)
    }

    @Test
    fun nothingNewer() {
        assertNull(pick("releases.json", "0.3.0", beta = false))
        assertNull(pick("releases.json", "0.3.0", beta = true))
        assertNull(pick("releases.json", "v0.2.0", beta = false))
        assertNull(pick("only-drafts-and-betas.json", "0.9.0", beta = false))
        assertEquals("v1.1.0-rc.1", pick("only-drafts-and-betas.json", "0.9.0", beta = true)!!.tag)
        assertNull(pickRelease("[]", "0.1.0", true, ::releaseIsNewer))
    }

    @Test
    fun missingOrInsecureAssets() {
        val r = pick("missing-assets.json", "0.1.0", beta = false)!!
        assertEquals("v0.2.0", r.tag)
        assertEquals("https://github.com/Lin8x/FluidMusic/releases/download/v0.2.0/FluidMusic.apk", r.apk)
        assertNull("plain HTTP links are dropped", r.sums)
        assertNull(r.sig)
        assertFalse(r.downloadable)
    }

    @Test(expected = Exception::class)
    fun notAReleaseList() {
        pickRelease("""{"message":"API rate limit exceeded"}""", "0.1.0", false, ::releaseIsNewer)
    }

    @Test
    fun installSources() {
        listOf("org.fdroid.fdroid", "org.fdroid.basic", "com.looker.droidify", "com.machiav3lli.fdroid", "in.sunilpaulmathew.izzyondroid").forEach {
            assertEquals(SourceKind.FDroid, installSourceOf(it).kind)
            assertEquals(it, installSourceOf(it).pkg)
        }
        assertEquals(SourceKind.Obtainium, installSourceOf("dev.imranr.obtainium").kind)
        assertEquals(SourceKind.Obtainium, installSourceOf("dev.imranr.obtainium.fdroid").kind)
        assertEquals(SourceKind.Play, installSourceOf("com.android.vending").kind)
        assertEquals(SourceKind.Direct, installSourceOf(null).kind)
        assertEquals(SourceKind.Direct, installSourceOf("com.android.shell").kind)
        assertEquals(SourceKind.Direct, installSourceOf("com.google.android.packageinstaller").kind)
        assertEquals(SourceKind.Direct, installSourceOf("org.mozilla.firefox").kind)
    }

    @Test
    fun checksOnceADayWhileOpen() {
        val now = 10 * CHECK_INTERVAL_MS
        assertTrue("never checked", checkDue(now, 0, auto = true, manual = false))
        assertFalse("checked an hour ago", checkDue(now, now - 3_600_000, auto = true, manual = false))
        assertTrue("a day ago", checkDue(now, now - CHECK_INTERVAL_MS, auto = true, manual = false))
        assertTrue("the clock went backwards", checkDue(now, now + 5_000, auto = true, manual = false))
        assertFalse("switched off", checkDue(now, 0, auto = false, manual = false))
        assertTrue("Check for updates always asks", checkDue(now, now, auto = false, manual = true))
    }

    @Test
    fun asksOncePerRelease() {
        assertTrue(shouldPrompt("v0.2.0", null, auto = true, manual = false))
        assertFalse("Later means not again for this release", shouldPrompt("v0.2.0", "v0.2.0", auto = true, manual = false))
        assertTrue("but a newer one asks", shouldPrompt("v0.3.0", "v0.2.0", auto = true, manual = false))
        assertTrue("Check for updates always shows it", shouldPrompt("v0.2.0", "v0.2.0", auto = false, manual = true))
        assertFalse(shouldPrompt("v0.3.0", "v0.2.0", auto = false, manual = false))
    }

    @Test
    fun diagnosticsHaveNoPrivateDetails() {
        val text = diagnosticsText(
            DiagInfo("0.1.0", 35, "TV", "org.fdroid.fdroid", autoCheck = false, canVerifyUpdates = false, serverConnected = true),
        )
        assertEquals(
            """
            FluidMusic 0.1.0 (Android)
            Android SDK: 35
            Device: TV
            Installed by: org.fdroid.fdroid
            Check for updates automatically: no
            Update signatures checked: no
            Server connected: yes
            """.trimIndent(),
            text,
        )
        val plain = diagnosticsText(DiagInfo("0.1.0", 28, "phone", null, true, true, false))
        assertTrue(plain.contains("Installed by: unknown"))
        assertTrue(plain.contains("Server connected: no"))
        for (t in listOf(text, plain)) {
            assertFalse(t.contains("http"))
            assertFalse(t.contains("fm_"))
            assertFalse(t.contains("@"))
        }
    }

    @Test
    fun fingerprints() {
        // SHA-256 of "abc", apksigner style.
        val f = certFingerprint("abc".toByteArray())
        assertEquals("BA:78:16:BF:8F:01:CF:EA:41:41:40:DE:5D:AE:22:23:B0:03:61:A3:96:17:7A:9C:B4:10:FF:61:F2:00:15:AD", f)
        assertTrue(sameFingerprint(f, f.lowercase().replace(":", "")))
        assertFalse(sameFingerprint(f, certFingerprint("abd".toByteArray())))
        assertFalse(sameFingerprint("", ""))
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", sha256Hex("abc".byteInputStream()))
    }

    private fun dirs(): Pair<File, File> = tmp.newFolder("files") to tmp.newFolder("shared_prefs")

    private val goodProfiles = """["{\"id\":\"p1\",\"name\":\"Test\",\"color\":\"#5E5CE6\"}"]"""

    @Test
    fun snapshotKeptWhenDataLoads() {
        val (files, prefs) = dirs()
        File(files, "profiles.json").writeText(goodProfiles)
        File(prefs, "updates.xml").writeText("<map/>")
        File(prefs, "androidx.work.workdb.xml").writeText("<map/>")
        Snapshot.take(files, prefs, "0.1.0")
        val snap = File(files, Snapshot.DIR)
        assertEquals("0.1.0", File(snap, "version").readText())
        assertTrue(File(snap, "files/profiles.json").exists())
        assertFalse("the snapshot doesn't copy itself", File(snap, "files/${Snapshot.DIR}").exists())
        assertTrue(File(snap, "shared_prefs/updates.xml").exists())
        assertFalse(File(snap, "shared_prefs/androidx.work.workdb.xml").exists())

        val out = Snapshot.recover(files, prefs, "0.2.0") { dataLoads(files) { it } }
        assertEquals(Snapshot.Outcome.Kept, out)
        assertFalse(snap.exists())
        assertEquals(goodProfiles, File(files, "profiles.json").readText())
    }

    @Test
    fun snapshotRestoredWhenDataDoesNotLoad() {
        val (files, prefs) = dirs()
        File(files, "profiles.json").writeText(goodProfiles)
        File(prefs, "updates.xml").writeText("<map>old</map>")
        Snapshot.take(files, prefs, "0.1.0")
        // The new version broke the data.
        File(files, "profiles.json").writeText("not json")
        File(prefs, "updates.xml").writeText("<map>new</map>")
        val out = Snapshot.recover(files, prefs, "0.2.0") { dataLoads(files) { it } }
        assertEquals(Snapshot.Outcome.Restored, out)
        assertEquals(goodProfiles, File(files, "profiles.json").readText())
        assertEquals("<map>old</map>", File(prefs, "updates.xml").readText())
        assertFalse(File(files, Snapshot.DIR).exists())
    }

    @Test
    fun snapshotLeftAloneWhenRestoreDoesNotHelp() {
        val (files, prefs) = dirs()
        File(files, "profiles.json").writeText(goodProfiles)
        Snapshot.take(files, prefs, "0.1.0")
        File(files, "profiles.json").writeText("not json")
        val out = Snapshot.recover(files, prefs, "0.2.0") { false }
        assertEquals(Snapshot.Outcome.RestoreFailed, out)
        assertTrue("never deleted while nothing loads", File(files, "${Snapshot.DIR}/files/profiles.json").exists())
    }

    @Test
    fun snapshotFromTheSameVersionIsDropped() {
        val (files, prefs) = dirs()
        File(files, "profiles.json").writeText(goodProfiles)
        Snapshot.take(files, prefs, "0.1.0")
        // The install was cancelled; the user kept using 0.1.0 and changed things.
        File(files, "profiles.json").writeText("[]")
        assertEquals(Snapshot.Outcome.Kept, Snapshot.recover(files, prefs, "0.1.0") { false })
        assertEquals("[]", File(files, "profiles.json").readText())
        assertFalse(File(files, Snapshot.DIR).exists())
        assertEquals(Snapshot.Outcome.None, Snapshot.recover(files, prefs, "0.1.0") { false })
    }

    @Test
    fun dataLoadsChecksRecordsAndSecrets() {
        val (files, _) = dirs()
        assertTrue("nothing yet is fine", dataLoads(files) { it })
        File(files, "profiles.json").writeText(goodProfiles)
        File(files, "conn").writeText("""{"url":"https://music.example.invalid","token":"made-up"}""")
        assertTrue(dataLoads(files) { it })
        assertFalse("a secret that won't open", dataLoads(files) { throw IllegalStateException("no key") })
        File(files, "profiles.json").writeText("""["{\"name\":\"no id\"}"]""")
        assertFalse(dataLoads(files) { it })
    }
}
