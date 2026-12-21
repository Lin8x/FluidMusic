package org.fluidmusic.android

import org.fluidmusic.android.ui.adaptive.HeightClass
import org.fluidmusic.android.ui.adaptive.NavStyle
import org.fluidmusic.android.ui.adaptive.WidthClass
import org.fluidmusic.android.ui.adaptive.WindowShape
import org.junit.Assert.assertEquals
import org.junit.Test

/** The six window shapes the layout is checked at, plus the edges between them. */
class WindowShapeTest {
    private fun check(w: Float, h: Float, width: WidthClass, height: HeightClass, nav: NavStyle) {
        val s = WindowShape.of(w, h)
        assertEquals("$w x $h width", width, s.width)
        assertEquals("$w x $h height", height, s.height)
        assertEquals("$w x $h nav", nav, s.nav)
    }

    @Test fun narrowAndTall() = check(390f, 844f, WidthClass.Compact, HeightClass.Regular, NavStyle.Tabs)
    @Test fun phoneShapedUpTo840() = check(700f, 1250f, WidthClass.Compact, HeightClass.Regular, NavStyle.Tabs)
    @Test fun medium() = check(744f, 1024f, WidthClass.Medium, HeightClass.Regular, NavStyle.Rail)
    @Test fun unfoldedFoldable() = check(673f, 841f, WidthClass.Medium, HeightClass.Regular, NavStyle.Rail)
    @Test fun wide() = check(1440f, 900f, WidthClass.Large, HeightClass.Regular, NavStyle.Sidebar)
    @Test fun veryWide() = check(2560f, 1080f, WidthClass.XLarge, HeightClass.Regular, NavStyle.Sidebar)
    @Test fun shortAndWide() = check(844f, 390f, WidthClass.Expanded, HeightClass.Short, NavStyle.Rail)
    @Test fun veryShort() = check(1280f, 320f, WidthClass.Large, HeightClass.Tiny, NavStyle.Rail)

    @Test fun switchesAtTheSharedBreakpoints() {
        assertEquals(WidthClass.Compact, WindowShape.of(599f, 700f).width)
        assertEquals(WidthClass.Medium, WindowShape.of(600f, 700f).width)
        assertEquals(WidthClass.Expanded, WindowShape.of(840f, 700f).width)
        assertEquals(WidthClass.Large, WindowShape.of(1200f, 700f).width)
        assertEquals(WidthClass.XLarge, WindowShape.of(1600f, 700f).width)
        assertEquals(HeightClass.Regular, WindowShape.of(1000f, 480f).height)
        assertEquals(HeightClass.Short, WindowShape.of(1000f, 479f).height)
        assertEquals(HeightClass.Tiny, WindowShape.of(1000f, 359f).height)
    }
}
