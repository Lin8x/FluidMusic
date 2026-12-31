package org.fluidmusic.android.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.CheckBoxOutlineBlank
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import org.fluidmusic.android.R
import org.fluidmusic.android.data.Choice
import org.fluidmusic.android.data.ChoiceList
import org.fluidmusic.android.data.ImportOrder
import org.fluidmusic.android.data.ImportResult
import org.fluidmusic.android.data.MOST_SONGS
import org.fluidmusic.android.data.Period
import org.fluidmusic.android.data.choose
import org.fluidmusic.android.data.chosen
import org.fluidmusic.android.data.countOf
import org.fluidmusic.android.data.SIZE_LIMITS
import org.fluidmusic.android.data.chosenAll
import org.fluidmusic.android.data.sizeLine
import org.fluidmusic.android.data.sizeOf
import org.fluidmusic.android.data.everything
import org.fluidmusic.android.data.listsOf
import org.fluidmusic.android.data.searchItems
import org.fluidmusic.android.data.yearsOf

// After an import file is read: one button brings everything. Whoever wants
// less can choose playlists and songs, a period, an order and a maximum. The
// same as the desktop app's ChooseMusic.tsx.

private val PERIODS = listOf(
    Period.Any to R.string.choose_any,
    Period.Month to R.string.choose_month,
    Period.Year to R.string.choose_year,
    Period.Years5 to R.string.choose_years5,
    Period.Between to R.string.choose_between,
)

private val ORDERS = listOf(ImportOrder.Same to R.string.choose_same, ImportOrder.Newest to R.string.choose_newest, ImportOrder.Oldest to R.string.choose_oldest)

private val Wide = Modifier.widthIn(max = 640.dp).fillMaxWidth()

@Composable
internal fun ChooseMusic(r: ImportResult, title: String, onBack: () -> Unit, onBring: (ImportResult) -> Unit) {
    var c by remember(r) { mutableStateOf(everything(r)) }
    var choosing by remember(r) { mutableStateOf(false) }
    var open by remember(r) { mutableStateOf<String?>(null) }
    val likes = stringResource(R.string.bring_likes)
    val lists = remember(r) { listsOf(r, likes) }
    val years = remember(r) { yearsOf(r) }
    val picked = remember(r, c) { choose(r, c) }
    val each = remember(lists, c) { chosenAll(lists, c) }
    val about = stringResource(R.string.choose_about, sizeLine(each.sumOf(::sizeOf)))
    val n = countOf(picked)
    val set = { keys: List<String>, on: Boolean -> c = c.copy(off = if (on) c.off - keys.toSet() else c.off + keys) }
    // The playlists come back where you left them.
    val place = androidx.compose.foundation.lazy.rememberLazyListState()
    lists.firstOrNull { it.key == open }?.let { return Songs(it, c, set) { open = null } }
    val back = { if (choosing) choosing = false else onBack() }
    BackHandler(onBack = back)
    val go = @Composable {
        BigButton(
            when {
                n == 0 -> stringResource(R.string.choose_none)
                choosing -> stringResource(R.string.choose_some, songCount(n))
                else -> stringResource(R.string.choose_all)
            },
            enabled = n > 0,
        ) { onBring(if (choosing) picked else r) }
    }
    val bar: @Composable () -> Unit = { Box(Modifier.fillMaxWidth().padding(12.dp)) { go() } }
    Page(place, bar = if (choosing) bar else null, top = { BackRow(back) }) {
        item {
            Column(Wide, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                T(title, 28.sp, FontWeight.ExtraBold, modifier = Modifier.semantics { heading() })
                T(stringResource(if (choosing) R.string.choose_open else R.string.choose_ready), 18.sp, FontWeight.Bold)
                Muted("${lists.size} ${if (lists.size == 1) "playlist" else "playlists"}, ${songCount(countOf(r))}" + if (choosing) "" else ". $about", 15.sp)
                if (!choosing) {
                    go()
                    QuietLink(stringResource(R.string.choose_open)) { choosing = true }
                    return@Column
                }
                if (years != null) {
                    Pick(stringResource(R.string.choose_period), PERIODS, c.period, { stringResource(it) }) { c = c.copy(period = it) }
                    if (c.period == Period.Between) {
                        val each = years.reversed().map { it to it }
                        Pick(stringResource(R.string.choose_from), each, c.from, { "$it" }) { c = c.copy(from = it) }
                        Pick(stringResource(R.string.choose_to), each, c.to, { "$it" }) { c = c.copy(to = it) }
                    }
                    Pick(stringResource(R.string.choose_order), ORDERS, c.order, { stringResource(it) }) { c = c.copy(order = it) }
                }
                Pick(stringResource(R.string.choose_most), MOST_SONGS.map { it to it }, c.most, {
                    if (it == 0) stringResource(R.string.choose_noMost) else stringResource(R.string.choose_upTo, "$it")
                }) { c = c.copy(most = it) }
                Pick(stringResource(R.string.choose_size), SIZE_LIMITS.map { it to it }, c.size, {
                    if (it == 0) stringResource(R.string.choose_noSize) else sizeLine(it * 1_000_000L)
                }) { c = c.copy(size = it) }
                Muted(about)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    T(stringResource(R.string.choose_lists), 16.sp, FontWeight.Bold, modifier = Modifier.weight(1f))
                    val all = lists.none { it.key in c.off }
                    if (lists.size > 1) QuietLink(stringResource(if (all) R.string.choose_pickNone else R.string.choose_pickAll)) { set(lists.map { it.key }, !all) }
                }
            }
        }
        if (choosing) items(lists) { l ->
            val on = l.key !in c.off
            val some = remember(l, c) { chosen(l, c).size }
            Row(Wide, verticalAlignment = Alignment.CenterVertically) {
                Tick(l.name, if (some == l.items.size) songCount(some) else "$some of ${songCount(l.items.size)}", on, Modifier.weight(1f)) { set(listOf(l.key), !on) }
                if (on) Btn(stringResource(R.string.choose_songs)) { open = l.key }
            }
        }
    }
}

/** A setting and the menu of what it can be. */
@Composable
private fun <A, L> Pick(label: String, all: List<Pair<A, L>>, value: A, name: @Composable (L) -> String, onPick: (A) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        T(label, 15.sp, modifier = Modifier.weight(1f))
        Box {
            Btn((all.firstOrNull { it.first == value } ?: all.first()).let { name(it.second) } + "  ▾") { open = true }
            DropdownMenu(open, { open = false }) {
                all.forEach { (v, l) ->
                    DropdownMenuItem({ Text(name(l) + if (v == value) "  ✓" else "") }, {
                        open = false
                        onPick(v)
                    })
                }
            }
        }
    }
}

/** A line with a box to tick, by tapping anywhere on it. */
@Composable
private fun Tick(name: String, sub: String, on: Boolean, modifier: Modifier = Modifier, flip: () -> Unit) {
    val state = if (on) "Ticked" else "Not ticked"
    Row(
        modifier.heightIn(min = 52.dp).tappable { flip() }.semantics(mergeDescendants = true) { stateDescription = state }.padding(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (on) Icons.Filled.CheckBox else Icons.Filled.CheckBoxOutlineBlank, null, Modifier.size(26.dp), tint = (if (on) P.pal.accentInk else P.pal.muted).color())
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            T(name, 15.sp, FontWeight.SemiBold, maxLines = 1)
            if (sub.isNotEmpty()) Muted(sub, maxLines = 1)
        }
    }
}

private val DAY = DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)

private fun dayName(day: String) = runCatching { LocalDate.parse(day).format(DAY) }.getOrDefault(day)

/** One playlist's songs, with a box on each. */
@Composable
private fun Songs(l: ChoiceList, c: Choice, set: (List<String>, Boolean) -> Unit, done: () -> Unit) {
    var words by remember(l.key) { mutableStateOf("") }
    val shown = remember(l, words) { searchItems(l.items, words) }
    BackHandler(onBack = done)
    Page(bar = { Box(Modifier.fillMaxWidth().padding(12.dp)) { BigButton(stringResource(R.string.choose_done), onClick = done) } }, top = {
        Column(Wide, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                BackRow(done)
                T(l.name, 18.sp, FontWeight.ExtraBold, maxLines = 1, modifier = Modifier.weight(1f).semantics { heading() })
                if (shown.isNotEmpty()) {
                    val all = shown.none { "${l.key}:$it" in c.off }
                    QuietLink(stringResource(if (all) R.string.choose_pickNone else R.string.choose_pickAll)) { set(shown.map { "${l.key}:$it" }, !all) }
                }
            }
            if (LocalTv.current) TvTextField(words, { words = it }, stringResource(R.string.bring_missingFind))
            else Field(words, { words = it }, stringResource(R.string.bring_missingFind))
        }
    }) {
        item {
            if (shown.isEmpty()) Muted("No songs match.") else Muted(stringResource(R.string.choose_songsSub), 15.sp)
        }
        items(shown) { i ->
            val s = l.items[i]
            val key = "${l.key}:$i"
            val on = key !in c.off
            Tick(s.title?.ifEmpty { null } ?: stringResource(R.string.bring_noTitle), listOfNotNull(s.artist, s.added?.let(::dayName)).joinToString(" · "), on, Wide) { set(listOf(key), !on) }
        }
    }
}
