package org.fluidmusic.android

import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import org.fluidmusic.android.data.Updater
import org.fluidmusic.android.ui.Nav
import org.fluidmusic.android.ui.Root
import org.fluidmusic.android.ui.Route

/**
 * The app's one window. Launchers open it through the entries in the manifest, one for each app
 * icon (see [org.fluidmusic.android.data.AppIcons]). The entry for the default icon has this class's
 * old name, MainActivity, so home screen icons from before the choice existed keep working.
 */
class PlayerActivity : ComponentActivity() {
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
        if (savedInstanceState == null) openFrom(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openFrom(intent)
    }

    /** The update notification opens About and updates. */
    private fun openFrom(intent: Intent?) {
        if (intent?.getStringExtra(Updater.EXTRA_OPEN) == "about") Nav.go(Route.Settings("about"))
    }

    override fun onStop() {
        super.onStop()
        (application as FluidApp).state.saveNow()
    }
}
