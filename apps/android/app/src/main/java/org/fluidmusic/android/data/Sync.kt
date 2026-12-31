package org.fluidmusic.android.data

import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.security.MessageDigest
import java.util.Base64
import org.fluidmusic.vault.recoveryOpen
import org.fluidmusic.vault.syncDeviceKeys
import org.fluidmusic.vault.syncDevicePublic
import org.fluidmusic.vault.syncNewId
import org.fluidmusic.vault.syncNewKey
import org.fluidmusic.vault.syncOpen
import org.fluidmusic.vault.syncSeal
import org.fluidmusic.vault.syncUnwrapKey
import org.fluidmusic.vault.syncVerificationCode
import org.fluidmusic.vault.syncWrapKey

/**
 * End-to-end encrypted sync of the active profile (same protocol as
 * apps/desktop/src/lib/sync.ts). The server stores sealed data and the sync
 * key wrapped for each linked device (X25519 + ML-KEM-768).
 */
class Sync(private val s: AppState) {
    /** "off", "syncing", "ok", "error", or "waiting": the device this one syncs with is off or away, which is normal. */
    var status by mutableStateOf("off")
        private set
    private val lock = Mutex()
    private var changeJob: Job? = null

    init {
        s.onChange += {
            if (s.data.sync != null) {
                changeJob?.cancel()
                changeJob = s.scope.launch {
                    delay(2000)
                    syncNow()
                }
            }
        }
        s.onActivated += { s.scope.launch { syncNow() } }
        // As soon as there's a (new) way to where it syncs.
        s.scope.launch { snapshotFlow { s.syncConn?.url }.collect { syncNow() } }
        s.scope.launch {
            while (isActive) {
                delay(60_000)
                syncNow()
            }
        }
    }

    fun deviceName(): String {
        val model = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android"
        return "FluidMusic on $model"
    }

    private fun toSynced(d: ProfileData): SyncedData {
        val p = s.activeProfile
        return SyncedData(
            settings = d.settings, likes = d.likes, playlists = d.playlists, clock = d.clock ?: Clock(),
            profile = SyncedProfile(p?.name ?: "", p?.color ?: "#5E5CE6", p?.photo, d.profileT ?: 0.0),
            stations = d.stations ?: emptyList(), podcasts = d.podcasts ?: emptyList(), episodes = d.episodes ?: emptyMap(),
            history = d.history ?: emptyList(), history_cleared_at = d.history_cleared_at ?: 0,
        )
    }

    private fun setInfo(f: (SyncInfo) -> SyncInfo) {
        val info = s.data.sync ?: return
        s.replace(s.data.copy(sync = f(info)))
    }

    private fun b64(b: ByteArray) = Base64.getEncoder().encodeToString(b)

    /** Turns sync on for the active profile. [name] is what the others see. */
    suspend fun enable(name: String = deviceName()) {
        val a = s.syncApi ?: return
        if (s.active?.mode != "normal") return
        val id = syncNewId()
        val key = syncNewKey()
        val device = syncNewId()
        val keys = syncDeviceKeys()
        val pub = syncDevicePublic(keys)
        val sealed = syncSeal(key, id, 1u, json.encodeToString(SyncedData.serializer(), toSynced(s.data)))
        a.syncCreate(id, sealed, buildJsonObject {
            put("id", device); put("name", name); put("public_key", pub); put("wrapped_key", syncWrapKey(pub, key, id))
        })
        s.replace(s.data.copy(sync = SyncInfo(id, key, 1, device, keys, 1, s.now())))
        status = "ok"
    }

    suspend fun disable() {
        val a = s.syncApi ?: return
        val info = s.data.sync ?: return
        runCatching { a.syncDelete(info.id, info.device) }.onFailure { if ((it as? ApiException)?.status != 404) throw it }
        s.replace(s.data.copy(sync = null))
        status = "off"
    }

    private fun applyRemote(remote: SyncedData) {
        val m = merge(toSynced(s.data), remote)
        val p = s.activeProfile
        if (p != null && (m.profile.name != p.name || m.profile.color != p.color || m.profile.photo != p.photo)) {
            runCatching { s.setPublic(m.profile.name, m.profile.color, m.profile.photo) }
        }
        s.replace(
            s.data.copy(
                settings = m.settings, likes = m.likes, playlists = m.playlists, clock = m.clock, profileT = m.profile.t,
                stations = m.stations, podcasts = m.podcasts, episodes = m.episodes,
                history = m.history, history_cleared_at = m.history_cleared_at,
            ),
        )
    }

    suspend fun syncNow() {
        if (s.data.sync == null || s.active?.mode != "normal" || s.active?.preview == true) return
        lock.withLock {
            status = "syncing"
            try {
                repeat(4) {
                    val a = s.syncApi ?: throw ApiException(0, "Can't reach the server")
                    val info = s.data.sync ?: return@withLock
                    val remote = a.syncGet(info.id, info.device)
                    var key = info.key
                    if (remote.epoch != info.epoch) {
                        val (w, e) = a.syncMyKey(info.id, info.device)
                        key = syncUnwrapKey(info.deviceKeys, w, info.id)
                        setInfo { it.copy(key = key, epoch = e) }
                    }
                    if (remote.version != info.version) {
                        applyRemote(json.decodeFromString(SyncedData.serializer(), syncOpen(key, info.id, remote.epoch.toUInt(), remote.data)))
                    }
                    if (remote.newKey) {
                        // A linked device was removed, and it may have had the key.
                        try {
                            changeKey(a, s.data.sync ?: return@withLock, remote)
                            status = "ok"
                            return@withLock
                        } catch (e: ApiException) {
                            if (e.status != 409) throw e
                            return@repeat
                        }
                    }
                    val sealed = syncSeal(key, info.id, remote.epoch.toUInt(), json.encodeToString(SyncedData.serializer(), toSynced(s.data)))
                    try {
                        val v = a.syncPut(info.id, info.device, remote.version, remote.epoch, sealed)
                        setInfo { it.copy(version = v, lastSynced = s.now(), lastError = null) }
                        status = "ok"
                        return@withLock
                    } catch (e: ApiException) {
                        if (e.status != 409) throw e
                    }
                }
                throw ApiException(0, "Too many changes at once; will try again")
            } catch (e: Exception) {
                if (s.syncServer?.nearby == true && (e as? ApiException)?.status in listOf(0, 502)) {
                    setInfo { it.copy(lastError = null) }
                    status = "waiting"
                    return@withLock
                }
                val msg = when ((e as? ApiException)?.status) {
                    403 -> "This device was removed from sync"
                    0 -> e.message ?: "Can't reach the server"
                    else -> e.message ?: "Sync failed"
                }
                setInfo { it.copy(lastError = msg) }
                status = "error"
            }
        }
    }

    suspend fun devices(): List<Api.DeviceInfo> {
        val info = s.data.sync ?: return emptyList()
        return s.syncApi?.syncDevices(info.id, info.device) ?: emptyList()
    }

    /** Gives every device a new sync key, except [revoke], which is removed. */
    private suspend fun changeKey(a: Api, info: SyncInfo, remote: Api.Blob, revoke: String? = null) {
        val newKey = syncNewKey()
        val keys = a.syncPublicKeys(info.id, info.device).filter { it.id != revoke }
        val sealed = syncSeal(newKey, info.id, (remote.epoch + 1).toUInt(), json.encodeToString(SyncedData.serializer(), toSynced(s.data)))
        val body = buildJsonObject {
            put("version", remote.version)
            putJsonArray("revoke") { revoke?.let { add(kotlinx.serialization.json.JsonPrimitive(it)) } }
            putJsonObject("keys") { keys.forEach { put(it.id, syncWrapKey(it.public_key, newKey, info.id)) } }
            put("data", b64(sealed))
        }
        val (v, e) = a.syncRotate(info.id, info.device, body)
        setInfo { it.copy(key = newKey, epoch = e, version = v, lastSynced = s.now(), lastError = null) }
    }

    suspend fun revoke(deviceId: String) {
        syncNow()
        val a = s.syncApi ?: return
        val info = s.data.sync ?: return
        changeKey(a, info, a.syncGet(info.id, info.device), deviceId)
        s.showToast("Revoked a device and rotated sync keys")
    }

    /**
     * Makes [words] able to bring this profile's data back: they get the sync
     * key like a device does, also after it changes. Tries them out, and then
     * the words from before stop working.
     */
    suspend fun addRecovery(words: String) {
        syncNow()
        val a = s.syncApi ?: throw ApiException(0, "Can't reach the server")
        val info = s.data.sync ?: throw ApiException(0, "Sync is off")
        val r = recoveryOpen(words)
        val pub = syncDevicePublic(r.keys)
        try {
            a.syncAddDevice(info.id, info.device, info.epoch, newDevice(r.id, "Recovery words", pub, info.key, info.id))
        } catch (e: ApiException) {
            if (e.status != 409) throw e // 409: added on an earlier try
        }
        val found = recoverKey(a, words)
        if (found.id != info.id || found.key != info.key) throw ApiException(0, "The words don't work")
        a.syncDevices(info.id, info.device).filter { isRecovery(it.id) && it.id != r.id }.forEach {
            changeKey(a, s.data.sync ?: return, a.syncGet(info.id, info.device), it.id)
        }
    }

    private fun newDevice(id: String, name: String, pub: String, key: String, space: String) = buildJsonObject {
        put("id", id); put("name", name); put("public_key", pub); put("wrapped_key", syncWrapKey(pub, key, space))
    }

    /** The space and key that belong to [words]; its `device` is the words' own id. */
    private suspend fun recoverKey(a: Api, words: String): SyncInfo {
        val r = recoveryOpen(words)
        val id = a.syncRecover(r.id)
        val (w, epoch) = a.syncMyKey(id, r.id)
        return SyncInfo(id, syncUnwrapKey(r.keys, w, id), epoch, r.id, r.keys, 0)
    }

    /** On a new device: makes a profile from the data that belongs to recovery [words]. */
    suspend fun recover(words: String) {
        val a = s.syncApi ?: throw ApiException(0, "Not connected")
        val from = recoverKey(a, words)
        val device = syncNewId()
        val keys = syncDeviceKeys()
        a.syncAddDevice(from.id, from.device, from.epoch, newDevice(device, deviceName(), syncDevicePublic(keys), from.key, from.id))
        importSynced(a, from.copy(device = device, deviceKeys = keys))
    }

    data class PendingLink(val code: String, val name: String, val publicKey: String, val verification: String)

    suspend fun lookUp(code: String): PendingLink {
        val a = s.syncApi ?: throw ApiException(0, "Not connected")
        val c = code.trim().uppercase().replace(" ", "")
        val (pub, name) = a.pairGet(c)
        return PendingLink(c, name, pub, syncVerificationCode(pub, c))
    }

    /** Same derivation as the desktop app, so a retried link isn't added twice. */
    fun linkDeviceId(code: String, publicKey: String): String {
        val d = MessageDigest.getInstance("SHA-256").digest("fluidmusic link|$code|$publicKey".encodeToByteArray())
        return d.take(16).joinToString("") { "%02x".format(it) }
    }

    /** Adds the new device, and returns its id in the sync space. */
    suspend fun approve(link: PendingLink): String {
        syncNow()
        val a = s.syncApi ?: throw ApiException(0, "Can't reach the server")
        val info = s.data.sync ?: throw ApiException(0, "Sync is off")
        val id = linkDeviceId(link.code, link.publicKey)
        try {
            a.syncAddDevice(info.id, info.device, info.epoch, buildJsonObject {
                put("id", id); put("name", link.name); put("public_key", link.publicKey)
                put("wrapped_key", syncWrapKey(link.publicKey, info.key, info.id))
            })
        } catch (e: ApiException) {
            if (e.status != 409) throw e
        }
        a.pairAnswer(link.code, buildJsonObject { put("sync", info.id); put("device", id) }.toString())
        return id
    }

    /** On a new device: returns the code to show and a function that waits for approval. */
    suspend fun startLinking(): Triple<String, String, suspend () -> Unit> {
        val a = s.syncApi ?: throw ApiException(0, "Not connected")
        val keys = syncDeviceKeys()
        val pub = syncDevicePublic(keys)
        val code = a.pairStart(pub, deviceName())
        return Triple(code, syncVerificationCode(pub, code)) { importSynced(a, takeKey(a, code, keys)) }
    }

    /** Asks for a sync space's key through [a], and waits until a device there gives it. */
    private suspend fun takeKey(a: Api, code: String, keys: String): SyncInfo {
        while (true) {
            val answer = a.pairTake(code)
            if (answer != null) {
                val o = json.parseToJsonElement(answer).jsonObject
                val id = o["sync"]!!.jsonPrimitive.content
                val device = o["device"]!!.jsonPrimitive.content
                val (w, epoch) = a.syncMyKey(id, device)
                return SyncInfo(id, syncUnwrapKey(keys, w, id), epoch, device, keys, 0)
            }
            delay(2000)
        }
    }

    /**
     * Joins the sync of a device that just approved this one, which shows it as
     * [name]. The active profile keeps everything it had: the next sync merges
     * both. [fresh] makes a new profile instead.
     */
    suspend fun join(a: Api, name: String, fresh: Boolean) {
        val keys = syncDeviceKeys()
        val code = a.pairStart(syncDevicePublic(keys), name)
        val info = withTimeoutOrNull(120_000) { takeKey(a, code, keys) } ?: throw ApiException(0, "The other device stopped answering. Try again.")
        if (fresh) importSynced(a, info) else s.replace(s.data.copy(sync = info))
    }

    /** Stops syncing this profile here. The other devices go on. */
    fun leave() {
        s.replace(s.data.copy(sync = null))
        status = "off"
    }

    /** Makes a profile from what's in a sync space. */
    private suspend fun importSynced(a: Api, info: SyncInfo) {
        val remote = a.syncGet(info.id, info.device)
        val sd = json.decodeFromString(SyncedData.serializer(), syncOpen(info.key, info.id, remote.epoch.toUInt(), remote.data))
        s.importProfile(
            sd.profile.name, sd.profile.color, sd.profile.photo,
            ProfileData(
                settings = sd.settings, likes = sd.likes, playlists = sd.playlists, clock = sd.clock, profileT = sd.profile.t,
                stations = sd.stations, podcasts = sd.podcasts, episodes = sd.episodes,
                history = sd.history, history_cleared_at = sd.history_cleared_at,
                sync = info.copy(epoch = remote.epoch, version = remote.version, lastSynced = s.now()),
            ),
        )
        status = "ok"
    }
}

/** Whether a synced device's id stands for recovery words (see recovery.rs in the vault). */
fun isRecovery(id: String) = id.startsWith("0ec0e4ed")
