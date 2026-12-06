package org.fluidmusic.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import org.fluidmusic.android.data.hexToHsl
import org.fluidmusic.android.data.hslToHex

// Android TV: there's no touch keyboard you'd want to type a server address or
// password with, so FluidMusic brings a full QWERTY keyboard driven by the
// remote's D-pad, as approved in the mockup.

private val LETTERS = listOf("1234567890", "qwertyuiop", "asdfghjkl'", "zxcvbnm,.-")
private val SYMBOLS = listOf("1234567890", "!@#\$%^&*()", "_+=/\\:;\"?", "<>[]{}~`|·")

@Composable
fun QwertyKeyboard(digitsOnly: Boolean, onKey: (String) -> Unit, onBackspace: () -> Unit, onDone: () -> Unit) {
    var shift by remember { mutableStateOf(false) }
    var symbols by remember { mutableStateOf(false) }
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
    val rows = if (digitsOnly) listOf("123", "456", "789") else if (symbols) SYMBOLS else LETTERS
    Column(verticalArrangement = Arrangement.spacedBy(6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        rows.forEachIndexed { r, row ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                row.forEachIndexed { c, ch ->
                    val label = if (shift && !symbols) ch.uppercase() else ch.toString()
                    Key(label, Modifier.then(if (r == 0 && c == 0) Modifier.focusRequester(first) else Modifier)) {
                        onKey(label)
                        if (shift) shift = false
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (digitsOnly) {
                Key("0") { onKey("0") }
            } else {
                Key(if (shift) "SHIFT ON" else "Shift", wide = 2) { shift = !shift }
                Key(if (symbols) "abc" else "#+=", wide = 2) { symbols = !symbols }
                Key("Space", wide = 4) { onKey(" ") }
            }
            Key("Delete", wide = 2) { onBackspace() }
            Key("Done", wide = 2, primary = true) { onDone() }
        }
    }
}

@Composable
private fun Key(label: String, modifier: Modifier = Modifier, wide: Int = 1, primary: Boolean = false, onClick: () -> Unit) {
    val pal = P.pal
    Box(
        modifier.width((52 * wide + 6 * (wide - 1)).dp).height(52.dp).tappable(RoundedCornerShape(8.dp), onClick)
            .background(if (primary) pal.accent.color() else pal.ctl.color()),
        contentAlignment = Alignment.Center,
    ) { T(label, 17.sp, FontWeight.SemiBold, if (primary) Color.White else pal.ink.color()) }
}

/** A text field for TV: shows the value and opens the on-screen keyboard. */
@Composable
fun TvTextField(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    password: Boolean = false,
    digits: Boolean = false,
    onDone: (() -> Unit)? = null,
) {
    val pal = P.pal
    var open by remember { mutableStateOf(false) }
    val shown = if (password) "•".repeat(value.codePointCount(0, value.length)) else value
    Box(
        Modifier.fillMaxWidth().height(56.dp).tappable(RoundedCornerShape(12.dp)) { open = true }.background(pal.ctl.color())
            .border(1.dp, pal.line2.color(), RoundedCornerShape(12.dp)).padding(horizontal = 16.dp),
        contentAlignment = Alignment.CenterStart,
    ) { if (value.isEmpty()) Muted(label, 17.sp) else T(shown, 20.sp) }
    if (open) {
        Dialog({ open = false }, DialogProperties(usePlatformDefaultWidth = false)) {
            Column(
                Modifier.fillMaxSize().background(pal.bg.color().copy(alpha = .96f)).padding(48.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                T(label, 22.sp, FontWeight.Bold)
                Spacer(Modifier.height(16.dp))
                Box(
                    Modifier.width(640.dp).height(64.dp).clip(RoundedCornerShape(12.dp)).background(pal.ctl.color()).padding(horizontal = 20.dp),
                    contentAlignment = Alignment.CenterStart,
                ) { T(if (password) shown else value.ifEmpty { " " }, 24.sp) }
                Spacer(Modifier.height(24.dp))
                QwertyKeyboard(
                    digitsOnly = digits,
                    onKey = { onChange(value + it) },
                    onBackspace = {
                        if (value.isNotEmpty()) {
                            val cut = value.offsetByCodePoints(value.length, -1)
                            onChange(value.substring(0, cut))
                        }
                    },
                    onDone = {
                        open = false
                        onDone?.invoke()
                    },
                )
            }
        }
    }
}

/**
 * Hue, saturation and lightness editor. With the D-pad, each row's − and +
 * buttons nudge the value; on touch screens they work the same way.
 */
@Composable
fun HslEditor(hex: String, onChange: (String) -> Unit) {
    val (h, s, l) = hexToHsl(hex)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).clip(RoundedCornerShape(8.dp)).background(hex.color()))
            Spacer(Modifier.width(12.dp))
            T(hex, 15.sp, FontWeight.SemiBold)
        }
        HslRow("Hue", h, 0, 359, 10) { onChange(hslToHex(it, s, l)) }
        HslRow("Saturation", s, 0, 100, 5) { onChange(hslToHex(h, it, l)) }
        HslRow("Lightness", l, 0, 100, 5) { onChange(hslToHex(h, s, it)) }
    }
}

@Composable
private fun HslRow(label: String, value: Int, min: Int, max: Int, step: Int, set: (Int) -> Unit) {
    val pal = P.pal
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Muted(label, 13.sp, Modifier.width(90.dp))
        Key("−") { set(if (label == "Hue") ((value - step) % 360 + 360) % 360 else (value - step).coerceAtLeast(min)) }
        Box(Modifier.width(180.dp).height(8.dp).clip(RoundedCornerShape(4.dp)).background(pal.line2.color())) {
            Box(Modifier.fillMaxWidth((value - min).toFloat() / (max - min)).height(8.dp).background(pal.accent.color()))
        }
        Key("+") { set(if (label == "Hue") (value + step) % 360 else (value + step).coerceAtMost(max)) }
        T("$value", 14.sp, modifier = Modifier.width(40.dp))
    }
}
