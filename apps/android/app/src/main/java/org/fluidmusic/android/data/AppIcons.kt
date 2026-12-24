package org.fluidmusic.android.data

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import androidx.annotation.DrawableRes
import androidx.annotation.StringRes
import org.fluidmusic.android.R

/** An icon in Settings, Appearance, App icon, and the launcher entry in the manifest that shows it. */
enum class AppIcon(val entry: String, @StringRes val label: Int, @DrawableRes val picture: Int) {
    Default("org.fluidmusic.android.MainActivity", R.string.icon_default, R.drawable.app_icon_default),
    Dark("org.fluidmusic.android.icon.Dark", R.string.icon_dark, R.drawable.app_icon_dark),
    Light("org.fluidmusic.android.icon.Light", R.string.icon_light, R.drawable.app_icon_light),
    Minimal("org.fluidmusic.android.icon.Minimal", R.string.icon_minimal, R.drawable.app_icon_minimal),
    Ocean("org.fluidmusic.android.icon.Ocean", R.string.icon_ocean, R.drawable.app_icon_ocean),
    Sunset("org.fluidmusic.android.icon.Sunset", R.string.icon_sunset, R.drawable.app_icon_sunset),
}

/** Switches between the launcher entries. Android keeps the choice, so nothing else is saved. */
object AppIcons {
    fun current(ctx: Context): AppIcon = AppIcon.entries.firstOrNull {
        it != AppIcon.Default &&
            ctx.packageManager.getComponentEnabledSetting(name(ctx, it)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
    } ?: AppIcon.Default

    fun choose(ctx: Context, icon: AppIcon) {
        // The new entry goes on before the others go off, so the launcher always has one.
        set(ctx, icon, PackageManager.COMPONENT_ENABLED_STATE_ENABLED)
        AppIcon.entries.filter { it != icon }.forEach { set(ctx, it, PackageManager.COMPONENT_ENABLED_STATE_DISABLED) }
    }

    private fun name(ctx: Context, icon: AppIcon) = ComponentName(ctx.packageName, icon.entry)

    private fun set(ctx: Context, icon: AppIcon, state: Int) =
        ctx.packageManager.setComponentEnabledSetting(name(ctx, icon), state, PackageManager.DONT_KILL_APP)
}
