package org.fluidmusic.android.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.History
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.fluidmusic.android.data.SearchEntry
import org.fluidmusic.android.data.clearSearches
import org.fluidmusic.android.data.forgetSearch
import org.fluidmusic.android.data.recentFor
import org.fluidmusic.android.data.searches
import java.text.DateFormat
import java.util.Date

/** Under the search box: your last searches, or one row of those that fit what you're typing. */
@Composable
fun RecentSearches(typed: String, onPick: (String) -> Unit) {
    val app = LocalApp.current
    val list = recentFor(app.searches, typed)
    if (list.isEmpty()) return
    if (typed.isNotBlank()) {
        Row(Modifier.fillMaxWidth().padding(top = 10.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            list.forEach { e -> FilterChipB(e.q, false) { onPick(e.q) } }
        }
        return
    }
    Column(Modifier.fillMaxWidth().padding(top = 18.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            T("Recent searches", 17.sp, FontWeight.Bold, modifier = Modifier.weight(1f))
            Box(Modifier.tappable { app.clearSearches() }.padding(8.dp)) { Muted("Clear all", 13.sp) }
        }
        list.forEach { SearchRow(it, null) { onPick(it.q) } }
        Box(Modifier.tappable { Nav.go(Route.Settings("Privacy")) }.padding(8.dp)) { T("See full history", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color()) }
    }
}

/** Settings › Privacy: everything you searched for on this device. */
@Composable
fun SearchHistorySection() {
    val app = LocalApp.current
    val list = app.searches
    var all by remember { mutableStateOf(false) }
    val fmt = remember { DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT) }
    SetRow(
        "Search history",
        "What you searched for, newest first. It stays on this device, encrypted with your profile." + if (list.isEmpty()) " Nothing yet." else "",
        below = if (list.isEmpty()) null else {
            {
                Column {
                    (if (all) list else list.take(10)).forEach { e -> SearchRow(e, fmt.format(Date(e.at))) { Nav.go(Route.Search(e.q)) } }
                    if (list.size > 10) Box(Modifier.tappable { all = !all }.padding(8.dp)) {
                        T(if (all) "Show fewer" else "Show all ${list.size}", 13.sp, FontWeight.SemiBold, P.pal.accentInk.color())
                    }
                }
            }
        },
    ) {
        if (list.isNotEmpty()) Btn("Clear", danger = true) {
            app.clearSearches()
            app.showToast("Search history cleared")
        }
    }
}

@Composable
private fun SearchRow(e: SearchEntry, time: String?, onPick: () -> Unit) {
    val app = LocalApp.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).tappable { onPick() }.padding(horizontal = 8.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.History, null, tint = P.pal.muted.color(), modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(12.dp))
            Column {
                T(e.q, 15.sp, maxLines = 1)
                if (time != null) Muted(time, 12.sp, maxLines = 1)
            }
        }
        IconButton(onClick = { app.forgetSearch(e.q) }) {
            Icon(Icons.Filled.Close, "Remove ${e.q} from search history", tint = P.pal.muted.color(), modifier = Modifier.size(18.dp))
        }
    }
}
