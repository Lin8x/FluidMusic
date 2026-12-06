package org.fluidmusic.android

import android.app.Application
import org.fluidmusic.android.data.AppState
import org.fluidmusic.android.data.Backups
import org.fluidmusic.android.data.Sync
import org.fluidmusic.android.playback.Playback

class FluidApp : Application() {
    lateinit var state: AppState
        private set
    lateinit var sync: Sync
        private set
    lateinit var backups: Backups
        private set

    override fun onCreate() {
        super.onCreate()
        state = AppState(this)
        sync = Sync(state)
        backups = Backups(state)
        Playback.init(this, state)
        if (state.conn != null) state.refreshLibrary()
    }
}
