package org.fluidmusic.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.fluidmusic.android.R
import org.fluidmusic.android.data.ApiException
import org.fluidmusic.android.data.ConfirmYou
import org.fluidmusic.android.data.Sync
import org.fluidmusic.vault.recoveryOpen
import org.fluidmusic.vault.recoveryWords

// 24 words on paper that bring synced data back when every device is lost.
// The words and the order are the same as in the computer app.

/** Settings › Sync. [has]: there's a set of words already. */
@Composable
internal fun RecoveryWords(sync: Sync, has: Boolean, onChange: () -> Unit) {
    val scope = rememberCoroutineScope()
    // Not kept across a rotation or a restart: they're shown again only as new words.
    var words by remember { mutableStateOf<List<String>?>(null) }
    var step by remember { mutableStateOf("show") }
    var ask by remember { mutableStateOf<List<Int>>(emptyList()) }
    var typed by remember { mutableStateOf(listOf("", "", "")) }
    var busy by remember { mutableStateOf(false) }
    var wrong by remember { mutableStateOf<Int?>(null) }
    var failed by remember { mutableStateOf(false) }
    val close = { words = null; step = "show"; typed = listOf("", "", ""); wrong = null; failed = false }
    SetRow(stringResource(R.string.words_title), stringResource(if (has) R.string.words_has else R.string.words_sub)) {
        Btn(stringResource(if (has) R.string.words_again else R.string.words_make)) {
            scope.launch { if (ConfirmYou.ask()) words = recoveryWords().split(" ") }
        }
    }
    val w = words ?: return
    when (step) {
        "show" -> Sheet(
            stringResource(R.string.words_write), close,
            yes = stringResource(R.string.words_written) to { ask = w.indices.shuffled(java.security.SecureRandom()).take(3).sorted(); step = "check" },
            no = stringResource(R.string.btn_cancel) to close,
        ) {
            Muted(stringResource(R.string.words_writeWhy))
            Row(Modifier.fillMaxWidth()) {
                for (half in listOf(0..11, 12..23)) Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    half.forEach { T("${it + 1}. ${w[it]}", 15.sp, FontWeight.SemiBold) }
                }
            }
        }
        "check" -> Sheet(
            stringResource(R.string.words_check), close,
            yes = stringResource(if (busy) R.string.words_testing else R.string.words_checkThem) to {
                wrong = ask.withIndex().firstOrNull { (i, n) -> typed[i].trim().lowercase() != w[n] }?.value
                failed = false
                if (wrong == null && !busy) {
                    busy = true
                    scope.launch {
                        runCatching { sync.addRecovery(w.joinToString(" ")) }.onSuccess { step = "done"; onChange() }.onFailure { failed = true }
                        busy = false
                    }
                }
            },
            no = stringResource(R.string.words_back) to { if (!busy) step = "show" },
        ) {
            Muted(stringResource(R.string.words_checkWhy))
            ask.forEachIndexed { i, n ->
                WordsField(typed[i], stringResource(R.string.words_nth, n + 1)) { v -> typed = typed.toMutableList().also { it[i] = v } }
            }
            Problem(wrong?.let { stringResource(R.string.words_wrong, it + 1) } ?: if (failed) stringResource(R.string.words_failed) else "")
        }
        else -> Sheet(stringResource(R.string.words_work), close, yes = stringResource(R.string.link_done) to close) { Muted(stringResource(R.string.words_keep)) }
    }
}

@Composable
private fun WordsField(value: String, label: String, onChange: (String) -> Unit) {
    if (LocalTv.current) TvTextField(value, onChange, label) else Field(value, onChange, label)
}

/** On a new device, once it's connected to the server. */
@Composable
internal fun UseWords(sync: Sync, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<Int?>(null) }
    val n = text.split(Regex("\\s+")).count { it.isNotEmpty() }
    SetupBackdrop {
        T(stringResource(R.string.words_title), 26.sp, FontWeight.ExtraBold, align = TextAlign.Center)
        Muted(stringResource(R.string.words_type), 14.sp, align = TextAlign.Center)
        WordsField(text, stringResource(R.string.words_title)) { text = it; err = null }
        Muted(stringResource(R.string.words_count, n), 12.sp)
        Problem(err?.let { stringResource(it) } ?: "")
        Btn(stringResource(if (busy) R.string.words_getting else R.string.words_get), primary = true, enabled = !busy && n == 24) {
            if (runCatching { recoveryOpen(text) }.isFailure) {
                err = R.string.words_mistyped
                return@Btn
            }
            busy = true
            scope.launch {
                runCatching { sync.recover(text) }.onFailure {
                    err = if ((it as? ApiException)?.status == 404) R.string.words_nothing else R.string.words_failed
                    busy = false
                }
            }
        }
        Btn(stringResource(R.string.words_back), onClick = onBack)
    }
}
