package org.fluidmusic.android

import android.app.ActivityManager
import android.app.Application
import org.fluidmusic.vault.setLightKeys
import org.fluidmusic.android.data.AppState
import android.app.UiModeManager
import android.content.pm.PackageManager
import android.content.res.Configuration
import org.fluidmusic.android.data.Backups
import org.fluidmusic.android.data.Discovery
import org.fluidmusic.android.data.Remote
import org.fluidmusic.android.data.Sync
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
    var tv = false
        private set

    override fun onCreate() {
        super.onCreate()
        val ui = getSystemService(UI_MODE_SERVICE) as UiModeManager
        tv = ui.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION || packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
        // TV boxes and low-memory phones get 64 MiB keys instead of 256 MiB.
        val am = getSystemService(ACTIVITY_SERVICE) as ActivityManager
        setLightKeys(tv || am.isLowRamDevice)
        state = AppState(this)
        sync = Sync(state)
        backups = Backups(state)
        discovery = Discovery(state)
        remote = Remote(state, this, tv)
        Playback.init(this, state)
        Playback.discovery = discovery
        Playback.remote = remote
        remote.start()
        if (state.conn != null) state.refreshLibrary()
    }
}
