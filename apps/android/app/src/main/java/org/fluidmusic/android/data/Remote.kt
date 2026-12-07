package org.fluidmusic.android.data

import android.content.Context
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.fluidmusic.android.playback.Playback
import java.io.File

/**
 * "Play on" between FluidMusic devices: this device as a target (registers,
 * reports, follows commands) and as a controller of another one.
 */
class Remote(private val s: AppState, ctx: Context, private val tv: Boolean) {
    val playerId: String = File(ctx.filesDir, "player-id").let { f ->
        f.takeIf { it.exists() }?.readText()?.trim()?.takeIf { it.length == 32 }
            ?: SecureBox.randomBytes(16).joinToString("") { "%02x".format(it) }.also { f.writeText(it) }
    }

    val name: String = "FluidMusic on ${Build.MODEL ?: "Android"}"
    private val kind = when {
        tv -> "tv"
        ctx.resources.configuration.smallestScreenWidthDp >= 600 -> "tablet"
        else -> "phone"
    }

    var others by mutableStateOf<List<RemotePlayer>>(emptyList())
        private set

    /** The device being controlled, if any, and its last state. */
    var target by mutableStateOf<RemotePlayer?>(null)
        private set
    var targetState by mutableStateOf<PlayerState?>(null)
        private set

    private var loop: Job? = null
    private var poll: Job? = null
    private var lastSeq = 0L

    fun start() {
        s.scope.launch {
            while (isActive) {
                val ready = s.syncConn != null && s.active != null
                if (ready && loop?.isActive != true) loop = s.scope.launch { run() }
                if (!ready) loop?.cancel()
                if (ready) {
                    runCatching { s.syncApi?.registerPlayer(playerId, name, kind) }
                    report()
                }
                delay(15_000)
            }
        }
    }

    fun report() {
        val a = s.syncApi ?: return
        if (target != null) return
        val t = Playback.current
        val st = PlayerState(
            track_id = t?.takeIf { it.isLibrary }?.id, title = t?.title, artist = t?.artist,
            position_ms = runCatching { Playback.player.currentPosition }.getOrDefault(0),
            duration_ms = t?.duration_ms ?: 0, playing = Playback.playing, volume = 1f,
        )
        s.scope.launch { runCatching { a.reportPlayer(playerId, st) } }
    }

    private suspend fun run() {
        val a = s.syncApi ?: return
        runCatching { a.registerPlayer(playerId, name, kind) }
        // Commands sent while this app was closed aren't replayed.
        lastSeq = runCatching { a.takeCommands(playerId, 0, 0).maxOfOrNull { it["seq"]!!.jsonPrimitive.long } ?: 0 }.getOrDefault(0)
        while (true) {
            try {
                for (c in a.takeCommands(playerId, lastSeq, 25)) {
                    lastSeq = maxOf(lastSeq, c["seq"]!!.jsonPrimitive.long)
                    apply(c)
                }
                report()
            } catch (e: Exception) {
                if (e is kotlinx.coroutines.CancellationException) throw e
                delay(5000)
                runCatching { a.registerPlayer(playerId, name, kind) }
            }
        }
    }

    private fun apply(c: JsonObject) {
        when (c["action"]?.jsonPrimitive?.content) {
            "load" -> {
                val ids = (c["track_ids"] as? JsonArray)?.map { it.jsonPrimitive.long } ?: return
                val byId = s.tracks.associateBy { it.id }
                val wanted = ids.mapNotNull { byId[it] }
                // In decoy mode, only songs in the decoy play here.
                val list = wanted.filter { s.albumVisible(it.album_id) }
                if (list.isEmpty()) return
                val first = wanted.getOrNull(c["index"]?.jsonPrimitive?.content?.toIntOrNull() ?: 0)
                Playback.playTracks(list, maxOf(0, list.indexOf(first)), external = true)
                c["position_ms"]?.jsonPrimitive?.long?.takeIf { it > 0 }?.let { Playback.seek(it) }
                if (c["play"]?.jsonPrimitive?.content == "false") Playback.player.pause()
            }
            "play" -> Playback.player.play()
            "pause" -> Playback.player.pause()
            "next" -> Playback.next(external = true)
            "previous" -> Playback.previous(external = true)
            "seek" -> c["position_ms"]?.jsonPrimitive?.long?.let { Playback.seek(it, external = true) }
        }
    }

    suspend fun refreshOthers() {
        others = runCatching { s.syncApi!!.players().filter { it.id != playerId } }.getOrDefault(emptyList())
    }

    fun send(c: JsonObject) {
        val a = s.syncApi ?: return
        val t = target ?: return
        s.scope.launch { runCatching { a.sendCommand(t.id, c) }.onFailure { s.showToast("Can't reach ${t.name}") } }
    }

    fun command(action: String) = send(buildJsonObject { put("action", action) })

    fun load(list: List<Track>, start: Int, positionMs: Long = 0, play: Boolean = true) {
        val own = list.filter { it.isLibrary }
        if (own.isEmpty()) return
        send(buildJsonObject {
            put("action", "load")
            putJsonArray("track_ids") { own.forEach { add(kotlinx.serialization.json.JsonPrimitive(it.id)) } }
            put("index", maxOf(0, own.indexOf(list.getOrNull(start))))
            put("position_ms", positionMs)
            put("play", play)
        })
    }

    /** Moves playback to another device (or back here with null), keeping your place. */
    fun select(p: RemotePlayer?) {
        poll?.cancel()
        val prev = target
        if (p != null) {
            target = p
            targetState = null
            val q = Playback.queue
            load(q.drop(maxOf(0, Playback.index)), 0, runCatching { Playback.player.currentPosition }.getOrDefault(0), Playback.playing)
            Playback.player.pause()
            // Instant Play on: wait for the next state change (long poll), or
            // poll every 2 s on servers that don't send a revision.
            poll = s.scope.launch {
                var rev: Long? = null
                while (isActive) {
                    try {
                        val a = s.syncApi ?: throw ApiException(0, "Not connected")
                        val r = rev?.let { a.playerAfter(p.id, it, 25) } ?: a.player(p.id)
                        if (!isActive) break
                        targetState = r.state
                        if (r.rev == null) delay(2000)
                        rev = r.rev
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        s.showToast("${p.name} isn't answering")
                        select(null)
                        break
                    }
                }
            }
            s.showToast("Now playing on ${p.name}")
            return
        }
        val st = targetState
        target = null
        targetState = null
        if (prev != null && st?.track_id != null) {
            s.tracks.firstOrNull { it.id == st.track_id }?.let { t ->
                send(buildJsonObject { put("action", "pause") })
                Playback.playTracks(listOf(t), 0, external = true)
                Playback.seek(st.position_ms, external = true)
                if (!st.playing) Playback.player.pause()
            }
        }
    }
}
