package org.fluidmusic.android.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class ApiException(val status: Int, message: String) : Exception(message)

/** Normalises a typed server address: adds http:// and strips trailing slashes. */
fun normaliseUrl(input: String): String {
    var u = input.trim()
    if (u.isEmpty()) return ""
    if (!u.startsWith("http://", true) && !u.startsWith("https://", true)) u = "http://$u"
    val parsed = u.toHttpUrlOrNull() ?: return ""
    val path = parsed.encodedPath.trimEnd('/')
    val port = if (parsed.port == okhttp3.HttpUrl.defaultPort(parsed.scheme)) "" else ":${parsed.port}"
    return "${parsed.scheme}://${parsed.host}$port$path"
}

fun validToken(t: String) = Regex("^fm_[0-9a-f]{64}$").matches(t.trim())

/** Client for the fluidmusic-server HTTP API. */
class Api(val conn: ServerConn, private val http: OkHttpClient = defaultClient) {
    companion object {
        val defaultClient: OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .build()
        internal val JSON = "application/json".toMediaType()
        private val OCTET = "application/octet-stream".toMediaType()
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    internal suspend fun call(
        method: String,
        path: String,
        body: RequestBody? = null,
        headers: Map<String, String> = emptyMap(),
    ): Pair<Int, ByteArray> = withContext(Dispatchers.IO) {
        val b = Request.Builder().url(conn.url + path).header("Authorization", "Bearer ${conn.token}")
        headers.forEach { (k, v) -> b.header(k, v) }
        b.method(method, body ?: if (method in setOf("POST", "PUT")) ByteArray(0).toRequestBody() else null)
        try {
            http.newCall(b.build()).execute().use { r ->
                val bytes = r.body?.bytes() ?: ByteArray(0)
                if (!r.isSuccessful) {
                    val msg = runCatching {
                        json.parseToJsonElement(bytes.decodeToString()).jsonObject["error"]?.jsonPrimitive?.content
                    }.getOrNull() ?: r.message.ifEmpty { "Request failed" }
                    throw ApiException(r.code, msg)
                }
                r.code to bytes
            }
        } catch (e: IOException) {
            throw ApiException(0, "Can't reach the server")
        }
    }

    internal suspend inline fun <reified T> get(path: String): T =
        json.decodeFromString(call("GET", path).second.decodeToString())

    suspend fun health(): Health = get("/api/health")
    suspend fun me(): Me = get("/api/me")
    suspend fun albums(): List<Album> = get("/api/albums")
    suspend fun album(id: Long): AlbumDetail = get("/api/albums/$id")
    suspend fun artists(): List<Artist> = get("/api/artists")
    suspend fun artist(id: Long): ArtistDetail = get("/api/artists/$id")
    suspend fun tracks(): List<Track> = get("/api/tracks?limit=5000")
    suspend fun search(q: String): SearchResults = get("/api/search?q=${enc(q)}&limit=30")

    // ---------- discovery and remote playback ----------

    suspend fun discover(genres: List<String>, artists: List<String>, limit: Int = 12): DiscoveryResult =
        get("/api/discover?genres=${enc(genres.joinToString(","))}&artists=${enc(artists.joinToString(","))}&limit=$limit")

    fun externalStreamUrl(e: ExternalSong) = "${conn.url}/api/discover/stream/${e.id}?token=${enc(conn.token)}"

    fun externalCoverUrl(e: ExternalSong) = if (e.has_cover) "${conn.url}/api/discover/cover/${e.id}?token=${enc(conn.token)}" else null

    suspend fun players(): List<RemotePlayer> = get("/api/players")
    suspend fun player(id: String): RemotePlayer = get("/api/players/$id")

    suspend fun registerPlayer(id: String, name: String, kind: String) {
        val body = buildJsonObject { put("id", id); put("name", name); put("kind", kind) }
        call("POST", "/api/players", body.toString().toRequestBody(JSON))
    }

    suspend fun reportPlayer(id: String, state: PlayerState) {
        call("PUT", "/api/players/$id/state", json.encodeToString(PlayerState.serializer(), state).toRequestBody(JSON))
    }

    suspend fun sendCommand(id: String, command: JsonObject) {
        call("POST", "/api/players/$id/commands", command.toString().toRequestBody(JSON))
    }

    suspend fun takeCommands(id: String, after: Long, wait: Int = 25): List<JsonObject> {
        val text = call("GET", "/api/players/$id/commands?after=$after&wait=$wait").second.decodeToString()
        return json.parseToJsonElement(text).let { e -> (e as kotlinx.serialization.json.JsonArray).map { it.jsonObject } }
    }

    fun streamUrl(id: Long, quality: String, canTranscode: Boolean): String {
        val kbps = when (quality) { "High" -> 256; "Normal" -> 160; "Data saver" -> 96; else -> null }
        val q = StringBuilder("token=${enc(conn.token)}")
        if (kbps != null && canTranscode) q.append("&format=opus&bitrate=$kbps")
        return "${conn.url}/api/tracks/$id/stream?$q"
    }

    fun coverUrl(trackId: Long) = "${conn.url}/api/tracks/$trackId/cover?token=${enc(conn.token)}"

    // ---------- sync ----------

    suspend fun syncCreate(id: String, data: ByteArray, device: JsonObject): Long {
        val body = buildJsonObject {
            put("id", id)
            put("data", java.util.Base64.getEncoder().encodeToString(data))
            put("device", device)
        }
        val r = call("POST", "/api/sync", body.toString().toRequestBody(JSON))
        return json.parseToJsonElement(r.second.decodeToString()).jsonObject["version"]!!.jsonPrimitive.content.toLong()
    }

    data class Blob(val data: ByteArray, val version: Long, val epoch: Int)

    suspend fun syncGet(id: String, device: String): Blob = withContext(Dispatchers.IO) {
        val req = Request.Builder().url("${conn.url}/api/sync/$id")
            .header("Authorization", "Bearer ${conn.token}").header("X-Device", device).build()
        try {
            http.newCall(req).execute().use { r ->
                if (!r.isSuccessful) throw ApiException(r.code, r.message)
                Blob(r.body!!.bytes(), r.header("x-version")!!.toLong(), r.header("x-epoch")!!.toInt())
            }
        } catch (e: IOException) {
            throw ApiException(0, "Can't reach the server")
        }
    }

    suspend fun syncPut(id: String, device: String, version: Long, epoch: Int, data: ByteArray): Long {
        val r = call(
            "PUT", "/api/sync/$id", data.toRequestBody(OCTET),
            mapOf("X-Device" to device, "X-Version" to version.toString(), "X-Epoch" to epoch.toString()),
        )
        return json.parseToJsonElement(r.second.decodeToString()).jsonObject["version"]!!.jsonPrimitive.content.toLong()
    }

    suspend fun syncDelete(id: String, device: String) {
        call("DELETE", "/api/sync/$id", headers = mapOf("X-Device" to device))
    }

    @Serializable
    data class DeviceInfo(val id: String, val name: String, val added_at: Long, val last_seen: Long? = null)

    @Serializable
    data class PublicKey(val id: String, val public_key: String)

    suspend fun syncDevices(id: String, device: String): List<DeviceInfo> = json.decodeFromString(
        ListSerializer(DeviceInfo.serializer()),
        call("GET", "/api/sync/$id/devices", headers = mapOf("X-Device" to device)).second.decodeToString(),
    )

    suspend fun syncPublicKeys(id: String, device: String): List<PublicKey> = json.decodeFromString(
        ListSerializer(PublicKey.serializer()),
        call("GET", "/api/sync/$id/public-keys", headers = mapOf("X-Device" to device)).second.decodeToString(),
    )

    suspend fun syncMyKey(id: String, device: String): Pair<String, Int> {
        val o = json.parseToJsonElement(
            call("GET", "/api/sync/$id/key", headers = mapOf("X-Device" to device)).second.decodeToString(),
        ).jsonObject
        return o["wrapped_key"]!!.jsonPrimitive.content to o["epoch"]!!.jsonPrimitive.content.toInt()
    }

    suspend fun syncAddDevice(id: String, device: String, epoch: Int, newDevice: JsonObject) {
        val body = buildJsonObject {
            put("epoch", epoch)
            put("device", newDevice)
        }
        call("POST", "/api/sync/$id/devices", body.toString().toRequestBody(JSON), mapOf("X-Device" to device))
    }

    suspend fun syncRotate(id: String, device: String, body: JsonObject): Pair<Long, Int> {
        val o = json.parseToJsonElement(
            call("POST", "/api/sync/$id/rotate", body.toString().toRequestBody(JSON), mapOf("X-Device" to device))
                .second.decodeToString(),
        ).jsonObject
        return o["version"]!!.jsonPrimitive.content.toLong() to o["epoch"]!!.jsonPrimitive.content.toInt()
    }

    suspend fun pairStart(publicKey: String, name: String): String {
        val body = buildJsonObject { put("public_key", publicKey); put("name", name) }
        return json.parseToJsonElement(call("POST", "/api/pair", body.toString().toRequestBody(JSON)).second.decodeToString())
            .jsonObject["code"]!!.jsonPrimitive.content
    }

    suspend fun pairGet(code: String): Pair<String, String> {
        val o = json.parseToJsonElement(call("GET", "/api/pair/${enc(code)}").second.decodeToString()).jsonObject
        return o["public_key"]!!.jsonPrimitive.content to o["name"]!!.jsonPrimitive.content
    }

    suspend fun pairAnswer(code: String, answer: String) {
        val body = buildJsonObject { put("answer", answer) }
        call("POST", "/api/pair/${enc(code)}/answer", body.toString().toRequestBody(JSON))
    }

    suspend fun pairTake(code: String): String? {
        val (status, bytes) = call("GET", "/api/pair/${enc(code)}/answer")
        if (status == 204 || bytes.isEmpty()) return null
        return json.parseToJsonElement(bytes.decodeToString()).jsonObject["answer"]?.jsonPrimitive?.content
    }

    // ---------- backups ----------

    @Serializable
    data class BackupItem(val name: String, val size: Long, val created_at: Long)

    suspend fun backupList(ns: String): List<BackupItem> =
        json.decodeFromString(ListSerializer(BackupItem.serializer()), call("GET", "/api/backups/$ns").second.decodeToString())

    suspend fun backupPut(ns: String, name: String, data: ByteArray) {
        call("PUT", "/api/backups/$ns/${enc(name)}", data.toRequestBody(OCTET))
    }

    suspend fun backupGet(ns: String, name: String): ByteArray = call("GET", "/api/backups/$ns/${enc(name)}").second

    suspend fun backupDelete(ns: String, name: String) {
        call("DELETE", "/api/backups/$ns/${enc(name)}")
    }
}

