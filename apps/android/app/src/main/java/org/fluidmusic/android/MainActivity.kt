package org.fluidmusic.android

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import org.fluidmusic.android.ui.Root

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Keep PINs, profiles and the library out of screenshots and the recents
        // view. Debug builds allow screenshots so the UI can be tested.
        if (!BuildConfig.DEBUG) {
            window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        }
        enableEdgeToEdge()
        val app = (application as FluidApp)
        val tv = app.tv
        setContent { Root(app.state, tv, app.sync, app.backups) }
    }

    /** Opening FluidMusic checks for an update about once a day, like FluidMessages (Updater.onAppOpen). */
    override fun onResume() {
        super.onResume()
        (application as FluidApp).updater.onAppOpen()
    }

    override fun onStop() {
        super.onStop()
        (application as FluidApp).state.saveNow()
    }
}
