package org.fluidmusic.android.ui

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.fluidmusic.android.R

// "Bring my music": the one place where a new user brings over what they have
// in Spotify, YouTube Music and other apps. An empty Home has it as the main
// button; a Home with songs shows a card until it's used or closed.

private fun prefs(ctx: Context) = ctx.getSharedPreferences("fm-ui", Context.MODE_PRIVATE)
private fun hide(ctx: Context) = prefs(ctx).edit().putBoolean("bring-hidden", true).apply()

/** Opens the page that imports from other music apps. */
fun openImport(ctx: Context) {
    hide(ctx)
    Nav.go(Route.Settings("Import"))
}

@Composable
fun BringMusicCard() {
    val ctx = LocalContext.current
    var hidden by remember { mutableStateOf(prefs(ctx).getBoolean("bring-hidden", false)) }
    if (hidden) return
    Column(
        Modifier.fillMaxWidth().padding(top = 14.dp).background(P.pal.card.color(), RoundedCornerShape(18.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(Modifier.weight(1f)) {
                T(stringResource(R.string.bring_title), 17.sp, FontWeight.Bold)
                Muted(stringResource(R.string.bring_sub), 14.sp)
            }
            Icon(
                Icons.Filled.Close, stringResource(R.string.bring_close), tint = P.pal.muted.color(),
                modifier = Modifier.tappable { hide(ctx); hidden = true }.padding(12.dp),
            )
        }
        Btn(stringResource(R.string.bring_go), primary = true) { openImport(ctx) }
    }
}
