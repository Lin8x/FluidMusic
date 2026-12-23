package org.fluidmusic.android.ui.adaptive

import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.unit.Dp

/**
 * The app picks its layout from the space its window actually has, width and
 * height, and never from the kind of device: a phone, a tablet in split
 * screen, a foldable, a Chromebook window or a TV all get the layout their
 * window fits. The sizes are shared by every platform (design/layout.json).
 */
enum class WidthClass { Compact, Medium, Expanded, Large, XLarge }
enum class HeightClass { Tiny, Short, Regular }

enum class NavStyle {
    /** Phone layout: bottom tabs, one pane, larger touch targets. */
    Tabs,
    /** A slim rail of icons with labels: medium windows and short ones. */
    Rail,
    /** The full sidebar with playlists. */
    Sidebar,
}

data class WindowShape(val width: WidthClass, val height: HeightClass) {
    val compact get() = width == WidthClass.Compact
    val nav get() = when {
        compact -> NavStyle.Tabs
        width == WidthClass.Medium || height != HeightClass.Regular -> NavStyle.Rail
        else -> NavStyle.Sidebar
    }

    companion object {
        /** Width and height in dp. */
        fun of(w: Float, h: Float): WindowShape {
            // Narrow and tall: under the medium width, or phone-shaped (about 9:16) up to the expanded width.
            val tall = w < Breakpoints.Expanded.value && h / maxOf(1f, w) >= Breakpoints.TALL_RATIO
            val width = when {
                w < Breakpoints.Medium.value || tall -> WidthClass.Compact
                w < Breakpoints.Expanded.value -> WidthClass.Medium
                w < Breakpoints.Large.value -> WidthClass.Expanded
                w < Breakpoints.XLarge.value -> WidthClass.Large
                else -> WidthClass.XLarge
            }
            val height = when {
                h < Breakpoints.Short.value -> HeightClass.Tiny
                h < Breakpoints.Regular.value -> HeightClass.Short
                else -> HeightClass.Regular
            }
            return WindowShape(width, height)
        }

        fun of(w: Dp, h: Dp) = of(w.value, h.value)
    }
}

/** The current window's shape, for screens that arrange themselves differently. */
val LocalWindowShape = staticCompositionLocalOf { WindowShape(WidthClass.Compact, HeightClass.Regular) }
