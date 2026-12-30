package org.fluidmusic.android.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.serialization.Serializable

// "Connect away from home": what the server's /api/away says. The words of
// the guide come from the server too (guide/away.json), so every app and the
// command line show the same steps.

/** One way in from outside. [working] is null when only a test can tell. */
@Serializable
data class AwayWay(val kind: String, val name: String, val url: String, val gate: Boolean = false, val working: Boolean? = null, val problem: String? = null)

/** How far a setup is. [step]: "tunnel", "gate", "address" or "connect". */
@Serializable
data class AwayJob(val step: String, val gate: Boolean, val done: Boolean, val problem: String? = null)

/** [no_easy]: why the easy setup can't run on this server, if it can't. */
@Serializable
data class AwayState(val ways: List<AwayWay> = emptyList(), val job: AwayJob? = null, val no_easy: String? = null)

@Serializable
data class AwayStep(val title: String, val text: String, val why: String? = null, val open: List<String>? = null, val copy: List<List<String>> = emptyList())

@Serializable
data class AwayMethod(
    val id: String,
    val kind: String? = null,
    val name: String,
    val tag: String? = null,
    val line: String,
    val warn: String? = null,
    val need: String,
    val time: String,
    val steps: List<AwayStep> = emptyList(),
    val address: String? = null,
)

@Serializable
data class AwayBox(val what: String, val name: String)

@Serializable
data class AwayLinks(val account: String, val tokens: String, val setup: String, val small: String)

@Serializable
data class AwayGuide(val token: List<AwayBox>, val links: AwayLinks, val easy: List<AwayStep>, val methods: List<AwayMethod>)

/** What stays at the provider after turning a way off. */
@Serializable
data class AwayLeft(val tunnel: String, val address: String, val gate: Boolean)

@Serializable
data class AwayOff(val left: AwayLeft? = null)

@Serializable
data class AwayDomains(val domains: List<String>, val more: Boolean)

@Serializable
data class AwayHost(val host: String)

@Serializable
data class AwayMore(val more: Boolean)

/** Where the easy setup is. Kept while the app is in the background, since two
 *  steps happen in the browser. It never holds a token. */
class AwayEasy {
    var step by mutableStateOf("account")
    var domains by mutableStateOf<List<String>>(emptyList())
    var more by mutableStateOf(false)
    var domain by mutableStateOf("")
    var host by mutableStateOf("")
    var gate by mutableStateOf(true)

    companion object {
        var kept: AwayEasy? = null
    }
}

enum class AwayMark { Done, Now, Failed, Waiting }

/** The lines shown while it's being set up, with how each one is doing. */
fun awayProgress(job: AwayJob?, gate: Boolean): List<Pair<String, AwayMark>> {
    val steps = listOf("tunnel", "gate", "address", "connect").filter { it != "gate" || gate }
    val at = steps.indexOf(job?.step).coerceAtLeast(0)
    return steps.mapIndexed { i, s ->
        s to when {
            job?.done == true || i < at -> AwayMark.Done
            i > at -> AwayMark.Waiting
            job?.problem != null -> AwayMark.Failed
            else -> AwayMark.Now
        }
    }
}
