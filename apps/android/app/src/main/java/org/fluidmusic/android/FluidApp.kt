package org.fluidmusic.android

import org.fluidmusic.android.data.Net
import android.app.ActivityManager
import android.app.Application
import org.fluidmusic.android.data.PhoneChip
import org.fluidmusic.vault.setLightKeys
import org.fluidmusic.vault.useSecurityChip
import org.fluidmusic.android.data.AppState
import android.app.UiModeManager
import android.content.pm.PackageManager
import android.content.res.Configuration
import org.fluidmusic.android.data.Backups
import org.fluidmusic.android.data.Discovery
import org.fluidmusic.android.data.LyricsStore
import org.fluidmusic.android.data.PhoneDownloader
import org.fluidmusic.android.data.Podcasts
import org.fluidmusic.android.data.Radio
import org.fluidmusic.android.data.Remote
import org.fluidmusic.android.data.SecureBox
import org.fluidmusic.android.data.Snapshot
import org.fluidmusic.android.data.Sync
import org.fluidmusic.android.data.Updater
import org.fluidmusic.android.data.dataLoads
import java.io.File
import org.fluidmusic.android.playback.NextSong
import org.fluidmusic.android.playback.OnlineSongs
import org.fluidmusic.android.playback.Playback

class FluidApp : Application() {
    lateinit var state: AppState
        private set
    lateinit var sync: Sync
        private set
    lateinit var backups: Backups
        private set
    lateinit var discovery: Discovery
        private set
    lateinit var remote: Remote
        private set
    lateinit var updater: Updater
        private set
    lateinit var radio: Radio
        private set
    lateinit var podcasts: Podcasts
        private set
    lateinit var lyrics: LyricsStore
        private set
    lateinit var phoneDownloads: PhoneDownloader
        private set
    var tv = false
        private set

    override fun onCreate() {
        super.onCreate()
        val ui = getSystemService(UI_MODE_SERVICE) as UiModeManager
        tv = ui.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION || packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
        // TV boxes and low-memory phones get 64 MiB keys instead of 256 MiB.
        val am = getSystemService(ACTIVITY_SERVICE) as ActivityManager
        setLightKeys(tv || am.isLowRamDevice)
        useSecurityChip(PhoneChip)
        // After an update: keep the data if it loads, or put back the copy made before installing.
        Snapshot.recover(filesDir, File(applicationInfo.dataDir, "shared_prefs"), BuildConfig.VERSION_NAME) { dataLoads(filesDir, SecureBox::open) }
        state = AppState(this)
        state.onOtherProfile += { org.fluidmusic.android.ui.Nav.forget() }
        Net.watch(this)
        updater = Updater(this)
        Updater.schedule(this, updater.auto, replace = false)
        sync = Sync(state)
        backups = Backups(state)
        discovery = Discovery(state)
        remote = Remote(state, this, tv)
        radio = Radio(state, discovery)
        podcasts = Podcasts(state, discovery)
        lyrics = LyricsStore(state, discovery)
        phoneDownloads = PhoneDownloader(this, state)
        Playback.init(this, state, OnlineSongs(state, phoneDownloads))
        Playback.discovery = discovery
        Playback.nextSong = NextSong(state, discovery, phoneDownloads)
        Playback.remote = remote
        remote.start()
        state.openKept()
        when {
            state.conn?.local == true || state.conn?.linked == true -> state.resumeLocal()
            state.conn != null -> state.refreshLibrary()
        }
    }
}
