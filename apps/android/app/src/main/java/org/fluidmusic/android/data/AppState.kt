package org.fluidmusic.android.data

import android.os.SystemClock
import androidx.compose.runtime.mutableIntStateOf
import android.content.Context
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import org.fluidmusic.vault.Session
import org.fluidmusic.vault.VaultException
import java.io.File
import java.util.Base64
import org.fluidmusic.vault.createProfile as vCreate
import org.fluidmusic.vault.decoyEnabled as vDecoyEnabled
import org.fluidmusic.vault.openProfile as vOpen
import org.fluidmusic.vault.readData as vRead
import org.fluidmusic.vault.readDecoy as vReadDecoy
import org.fluidmusic.vault.setDecoy as vSetDecoy
import org.fluidmusic.vault.setLock as vSetLock
import org.fluidmusic.vault.setPublic as vSetPublic
import org.fluidmusic.vault.unlockProfile as vUnlock
import org.fluidmusic.vault.writeData as vWrite
import org.fluidmusic.vault.writeDecoy as vWriteDecoy
import org.fluidmusic.vault.linkFinish as vLinkFinish
import org.fluidmusic.vault.linkForget as vLinkForget
import org.fluidmusic.vault.linkOpen as vLinkOpen
import org.fluidmusic.vault.startLocalLibrary as vStartLocal

enum class ServerStatus { None, Checking, Ok, Offline, Denied }

/**
 * Everything the app knows, as Compose state. Profile data is encrypted by
 * the Rust vault (the same code as the desktop app); records live in the app's
 * private files, and the device secret is sealed by the Android Keystore.
 */
class AppState(private val ctx: Context) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    /** A string from res/values/strings.xml, for toasts from outside the UI. */
    fun str(id: Int, vararg args: Any): String = ctx.getString(id, *args)
    private val files = ctx.filesDir

    // ---------- device-level storage ----------

    internal fun readFile(name: String): String? = File(files, name).takeIf { it.exists() }?.readText()

    internal fun writeFile(name: String, text: String?) {
        val f = File(files, name)
        if (text == null) f.delete() else {
            val tmp = File(files, "$name.tmp")
            tmp.writeText(text)
            tmp.renameTo(f)
        }
    }

    private fun readSecret(name: String): String? = runCatching {
        File(files, name).takeIf { it.exists() }?.readBytes()?.let { SecureBox.open(it).decodeToString() }
    }.getOrNull()

    private fun writeSecret(name: String, value: String?) {
        val f = File(files, name)
        if (value == null) f.delete() else f.writeBytes(SecureBox.seal(value.encodeToByteArray()))
    }

    /** Random device secret kept sealed by the Keystore; mixed into profile keys. */
    val deviceSecret: ByteArray by lazy {
        readSecret("device-secret")?.let { Base64.getDecoder().decode(it) } ?: SecureBox.randomBytes(32).also {
            writeSecret("device-secret", Base64.getEncoder().encodeToString(it))
        }
    }

    var conn by mutableStateOf(readSecret("conn")?.let { runCatching { json.decodeFromString(ServerConn.serializer(), it) }.getOrNull() })
        private set

    val backupServers = mutableStateListOf<ServerConn>().apply {
        readSecret("servers")?.let { s -> runCatching { addAll(json.decodeFromString(ListSerializer(ServerConn.serializer()), s)) } }
    }

    private fun saveServers() = writeSecret("servers", json.encodeToString(ListSerializer(ServerConn.serializer()), backupServers.toList()))

    fun addBackupServer(c: ServerConn) {
        backupServers.removeAll { it.url == c.url }
        backupServers.add(c)
        saveServers()
    }

    fun removeBackupServer(url: String) {
        backupServers.removeAll { it.url == url }
        saveServers()
    }

    var usingBackup by mutableStateOf<ServerConn?>(null)
        private set

    val api by derivedStateOf { (usingBackup ?: conn)?.let { Api(it) } }

    /** The server chosen for sync, server backups and Play on when the music lives on this device. */
    var syncServer by mutableStateOf(readSecret("sync-server")?.let { runCatching { json.decodeFromString(ServerConn.serializer(), it) }.getOrNull() })
        private set

    fun chooseSyncServer(c: ServerConn?) {
        syncServer = c
        writeSecret("sync-server", c?.let { json.encodeToString(ServerConn.serializer(), it) })
    }

    /** Where sync, server backups and Play on go: the music server, or the chosen sync server. */
    val syncConn by derivedStateOf {
        conn?.takeIf { !it.local }?.let { usingBackup ?: it } ?: if (syncServer?.self == true) conn else syncServer
    }
    val syncApi by derivedStateOf { syncConn?.let { Api(it) } }

    fun connect(c: ServerConn) {
        conn = c
        writeSecret("conn", json.encodeToString(ServerConn.serializer(), c))
        refreshLibrary()
    }

    /** Starts the library inside the app (no server needed) and returns where it runs. */
    private suspend fun startLocal(): ServerConn = withContext(Dispatchers.IO) {
        @Suppress("DEPRECATION")
        val music = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_MUSIC)
        val lib = vStartLocal(File(files, "library").path, music.path)
        ServerConn(lib.url, lib.token, ctx.getString(org.fluidmusic.android.R.string.this_device), local = true)
    }

    /** Plays music stored on this device, with no server. A server can still be added for sync. */
    suspend fun useThisDevice() {
        connect(startLocal())
    }

    private val linkDir get() = File(files, "link").path

    /** The connection to the linked server, on this device. [key]: what its downloads are filed under already. */
    private suspend fun openLinked(name: String?, key: String?): ServerConn = withContext(Dispatchers.IO) {
        val at = vLinkOpen(linkDir, false)
        val c = ServerConn(at.url, at.token, name, linked = true, key = key)
        if (key != null) c else c.copy(key = "http://${Api(c).connection().device}.linked")
    }

    /** Waits until the link asked for with [askLink] is approved on the other screen, then uses it. */
    suspend fun finishLink(key: String? = null) {
        val name = withContext(Dispatchers.IO) { vLinkFinish(linkDir) }
        connect(openLinked(name, key))
    }

    /** At start: the local library's address changes each run, so start it again. */
    fun resumeLocal() {
        localStart = scope.launch { startAgain() }
    }

    /** The start of this device's own library, until it runs. Playing waits for it (see Playback.playTracks). */
    var localStart: Job? = null
        private set

    private suspend fun startAgain() {
        try {
            val was = conn
            val c = if (was?.linked == true) openLinked(was.name, was.key) else startLocal()
            conn = c
            writeSecret("conn", json.encodeToString(ServerConn.serializer(), c))
            refreshLibrary()
            // The way to the device this one syncs with gets a new address each run too.
            syncServer?.takeIf { it.nearby && c.local }?.let { s ->
                runCatching { Api(c).nearbyOpen() }.onSuccess { chooseSyncServer(s.copy(url = it.url, token = it.token)) }
            }
        } catch (e: Exception) {
            status = ServerStatus.Offline
        }
    }

    fun disconnect() {
        // The device's key goes too; the server's list still has it until it's removed there.
        if (conn?.linked == true) scope.launch(Dispatchers.IO) { runCatching { vLinkForget(linkDir) } }
        conn = null
        usingBackup = null
        writeSecret("conn", null)
        health = null
        me = null
        albums = emptyList()
        artists = emptyList()
        tracks = emptyList()
        libraryLoaded = false
        synced = false
        status = ServerStatus.None
        scope.launch(Dispatchers.IO) { kept.clear() }
    }

    // ---------- library ----------

    var status by mutableStateOf(if (conn != null) ServerStatus.Checking else ServerStatus.None)
    var health by mutableStateOf<Health?>(null)
    var me by mutableStateOf<Me?>(null)
    var albums by mutableStateOf<List<Album>>(emptyList())
    var artists by mutableStateOf<List<Artist>>(emptyList())
    var tracks by mutableStateOf<List<Track>>(emptyList())
    var libraryLoaded by mutableStateOf(false)

    val downloads by lazy { Downloads(File(files, "downloads")) }

    /** The server downloads belong to (the main one, even while a backup answers). */
    val downloadServer get() = conn?.takeIf { !it.local }?.filed

    /** The lists came from the server since the app started, not only from the copy kept here. */
    var synced by mutableStateOf(false)
        private set

    private val kept by lazy {
        // Older versions kept it here, only for people with downloads. This device's own library lives in a folder of that name.
        File(files, "library").takeIf { it.isFile }?.delete()
        KeptLibraryFile(File(files, "library-list"), SecureBox::seal, SecureBox::open)
    }

    /** At start: opens the library as it was last seen, while the server is still being asked. */
    fun openKept(): Job = scope.launch {
        val key = keptKey(conn ?: return@launch)
        val k = withContext(Dispatchers.IO) { kept.read(key) } ?: return@launch
        // The server was quicker, or you signed out meanwhile.
        if (libraryLoaded || conn?.let(::keptKey) != key) return@launch
        show(k)
    }

    private fun show(k: KeptLibrary) {
        health = k.health
        me = k.me
        albums = k.albums
        artists = k.artists
        tracks = k.tracks
        libraryLoaded = true
        fillPlaylists()
    }

    private suspend fun reachable(c: ServerConn) = runCatching { Api(c).me() }.isSuccess

    /** Everything the library shows, all at once and off the main thread (big lists take a moment to read). */
    private suspend fun fetch(a: Api, key: String): KeptLibrary = withContext(Dispatchers.IO) {
        val h = async { a.health() }
        val m = async { a.me() }
        val al = async { a.albums() }
        val ar = async { a.artists() }
        val t = async { a.tracks() }
        KeptLibrary(key, h.await(), m.await(), al.await(), ar.await(), t.await())
    }

    /** Gets the library from the server again. [quiet]: a try on its own, so it says nothing until it works. */
    fun refreshLibrary(quiet: Boolean = false): Job = scope.launch {
        val main = conn ?: return@launch
        if (!quiet) status = ServerStatus.Checking
        val backup = if (reachable(main)) null else backupServers.firstOrNull { reachable(it) }
        if (conn != main) return@launch
        usingBackup = backup
        val a = api ?: return@launch
        try {
            val got = fetch(a, keptKey(main))
            if (conn != main) return@launch
            show(got)
            synced = true
            status = ServerStatus.Ok
            migrateServerKeys()
            // A backup server has its own id, so only the main one's list is kept.
            if (backup == null) withContext(Dispatchers.IO) { runCatching { kept.write(got) } }
        } catch (e: ApiException) {
            if (conn != main) return@launch
            status = if (e.status == 401 || e.status == 403) ServerStatus.Denied else ServerStatus.Offline
            // This device was signed out on the server: don't open with its library again.
            if (status == ServerStatus.Denied) withContext(Dispatchers.IO) { kept.clear() }
        }
        if (conn == null) withContext(Dispatchers.IO) { kept.clear() }
    }

    /** An album's or artist's page from the library already here, until the server's answer comes (or when it can't). */
    fun albumHere(id: Long): AlbumDetail? = albumIn(id, visibleAlbums, allVisibleTracks)
    fun artistHere(id: Long): ArtistDetail? = artistIn(id, artists, visibleAlbums, allVisibleTracks)

    /** Likes and playlists are keyed by the server's stable id. */
    val serverKey by derivedStateOf { health?.id ?: conn?.url ?: "" }

    fun trackKey(t: Track) = "$serverKey|${t.id}"

    // ---------- profiles ----------

    private val records = mutableStateListOf<String>().apply {
        readFile("profiles.json")?.let { s -> runCatching { addAll(json.decodeFromString(ListSerializer(String.serializer()), s)) } }
    }

    val profiles by derivedStateOf { records.map { json.decodeFromString(ProfileRecord.serializer(), it) } }

    private fun saveRecords() = writeFile("profiles.json", json.encodeToString(ListSerializer(String.serializer()), records.toList()))

    private fun recordOf(id: String) = records.first { json.decodeFromString(ProfileRecord.serializer(), it).id == id }

    private fun putRecord(r: String) {
        val id = json.decodeFromString(ProfileRecord.serializer(), r).id
        val i = records.indexOfFirst { json.decodeFromString(ProfileRecord.serializer(), it).id == id }
        if (i < 0) records.add(r) else records[i] = r
        saveRecords()
    }

    data class Active(val id: String, val session: Session, val mode: String, val preview: Boolean = false)

    var active by mutableStateOf<Active?>(null)
        private set
    var data by mutableStateOf(ProfileData())
        private set
    private var previewData by mutableStateOf<ProfileData?>(null)
    var unlocking by mutableStateOf<String?>(null)

    val activeProfile by derivedStateOf { active?.let { a -> profiles.firstOrNull { it.id == a.id } } }
    val inDecoy by derivedStateOf { active?.let { it.mode == "decoy" || it.preview } ?: false }
    val viewData by derivedStateOf { previewData ?: data }
    val settings by derivedStateOf { viewData.settings }

    private fun parseData(s: String): ProfileData = runCatching { json.decodeFromString(ProfileData.serializer(), s) }.getOrDefault(ProfileData())

    /** Called when what's open changes to another profile, or into or out of decoy mode: nothing searched for carries over. */
    val onOtherProfile = mutableListOf<() -> Unit>()
    private var openedLast: Pair<String, String>? = null

    private fun activate(id: String, session: Session, mode: String) {
        if (openedLast != null && openedLast != id to mode) onOtherProfile.forEach { it() }
        openedLast = id to mode
        data = parseData(vRead(recordOf(id), session))
        previewData = null
        active = Active(id, session, mode)
        unlocking = null
        writeFile("last-profile", id)
        onActivated.forEach { it() }
        fillPlaylists()
    }

    /** Called when a profile opens (sync and backups listen). */
    val onActivated = mutableListOf<() -> Unit>()

    /** Called after the profile's data changes (sync listens). */
    val onChange = mutableListOf<() -> Unit>()

    private var saveJob: Job? = null

    private fun scheduleSave() {
        saveJob?.cancel()
        saveJob = scope.launch {
            delay(250)
            saveNow()
        }
    }

    fun saveNow() {
        val a = active ?: return
        if (a.preview) return
        runCatching { putRecord(vWrite(recordOf(a.id), a.session, json.encodeToString(ProfileData.serializer(), data))) }
    }

    fun now() = System.currentTimeMillis().toDouble()

    /** Changes the data, stamps what changed (for sync) and saves. */
    fun update(f: (ProfileData) -> ProfileData) {
        val a = active ?: return
        if (a.preview) return
        val before = data
        val after = f(before)
        data = after.copy(clock = stamp(before.clock ?: Clock(), before, after, now()))
        scheduleSave()
        onChange.forEach { it() }
    }

    /** Replaces the data without stamping (merged sync data, restores). */
    fun replace(d: ProfileData) {
        val a = active ?: return
        if (a.preview) return
        data = d
        scheduleSave()
    }

    fun updateSettings(f: (Settings) -> Settings) = update { it.copy(settings = f(it.settings)) }

    /** Creates a profile and opens it. */
    @Throws(VaultException::class)
    fun createProfile(name: String, color: String, photo: String?, lockKind: String?, secret: String?) {
        val r = vCreate(name, color, photo, lockKind, secret, json.encodeToString(ProfileData.serializer(), ProfileData()), epoch().toULong(), deviceSecret)
        putRecord(r.profile)
        active?.session?.forget()
        activate(json.decodeFromString(ProfileRecord.serializer(), r.profile).id, r.session, "normal")
    }

    /** Creates a profile from synced data (linking) and opens it. */
    fun importProfile(name: String, color: String, photo: String?, d: ProfileData) {
        val r = vCreate(name, color, photo, null, null, json.encodeToString(ProfileData.serializer(), d), epoch().toULong(), deviceSecret)
        putRecord(r.profile)
        active?.session?.forget()
        activate(json.decodeFromString(ProfileRecord.serializer(), r.profile).id, r.session, "normal")
    }

    fun epoch() = System.currentTimeMillis() / 1000

    fun choose(id: String) {
        val p = profiles.firstOrNull { it.id == id } ?: return
        if (active?.id == id && active?.preview == false) return
        lockNow()
        if (p.lock != null) {
            unlocking = id
            return
        }
        activate(id, vOpen(recordOf(id), deviceSecret), "normal")
    }

    /** Tries a PIN or password; returns the error, or null when it opened.
     *  Key derivation takes about a second, so it runs off the main thread. */
    suspend fun unlock(id: String, secret: String): VaultException? {
        val rec = recordOf(id)
        val r = withContext(Dispatchers.Default) { vUnlock(rec, secret, epoch().toULong(), deviceSecret) }
        putRecord(r.profile)
        val s = r.session ?: return r.error ?: VaultException.Other("Couldn't unlock")
        activate(id, s, s.mode())
        return null
    }

    fun lockNow() {
        val a = active ?: return
        saveNow()
        a.session.forget()
        active = null
        previewData = null
        data = ProfileData()
        if (profiles.firstOrNull { it.id == a.id }?.lock != null) unlocking = a.id
    }

    /** After how many minutes away from the app it asks for the PIN or password again; 0 is never. On this device only. */
    var lockAfter by mutableIntStateOf(readFile("lock-after")?.trim()?.toIntOrNull() ?: 5)
        private set

    fun changeLockAfter(minutes: Int) {
        lockAfter = minutes
        writeFile("lock-after", "$minutes")
    }

    private var leftAt: Long? = null

    /** The app went out of sight. Sync and playback go on. */
    fun left() {
        leftAt = SystemClock.elapsedRealtime()
    }

    /** It's back: locks if it was away for too long. */
    fun cameBack() {
        val away = leftAt?.let { SystemClock.elapsedRealtime() - it }
        leftAt = null
        if (away != null && asksAgain(away, lockAfter) && activeProfile?.lock != null) lockNow()
    }

    fun switchProfile() {
        lockNow()
        unlocking = null
    }

    /** Opens the right profile at start: the only one, or the last one used if it has no lock. */
    fun autoOpen() {
        if (active != null || unlocking != null) return
        val list = profiles
        if (list.size == 1) choose(list[0].id)
        else readFile("last-profile")?.let { last -> list.firstOrNull { it.id == last && it.lock == null }?.let { choose(it.id) } }
    }

    private fun normal(): Active = active?.takeIf { it.mode == "normal" } ?: throw IllegalStateException("Only the normal mode can do this")

    fun setPublic(name: String, color: String, photo: String?) {
        val a = active ?: return
        putRecord(vSetPublic(recordOf(a.id), name, color, photo))
        if (a.mode == "normal") {
            data = data.copy(profileT = now())
            scheduleSave()
            onChange.forEach { it() }
        }
    }

    fun setLock(kind: String?, secret: String?) {
        saveNow()
        val a = normal()
        val r = vSetLock(recordOf(a.id), a.session, kind, secret, deviceSecret)
        putRecord(r.profile)
        active = a.copy(session = r.session)
        // A new or removed PIN/password makes the stored one useless: forget it.
        Fingerprint.forget(ctx, a.id)
    }

    /**
     * Checks a PIN or password for the open profile without switching to it:
     * true only for the normal mode's own one (never the decoy one). A wrong
     * try counts like one on the lock screen.
     */
    suspend fun checkNormalSecret(secret: String): Boolean {
        val a = active?.takeIf { it.mode == "normal" && !it.preview } ?: return false
        val rec = recordOf(a.id)
        val r = withContext(Dispatchers.Default) { vUnlock(rec, secret, epoch().toULong(), deviceSecret) }
        putRecord(r.profile)
        val ses = r.session ?: return false
        val ok = ses.mode() == "normal"
        ses.forget()
        return ok
    }

    /** Unlocks with a secret from fingerprint unlock: only ever into the normal mode. */
    suspend fun unlockNormal(id: String, secret: String): Boolean {
        val rec = recordOf(id)
        val r = withContext(Dispatchers.Default) { vUnlock(rec, secret, epoch().toULong(), deviceSecret) }
        putRecord(r.profile)
        val ses = r.session ?: return false
        if (ses.mode() != "normal") {
            ses.forget()
            return false
        }
        activate(id, ses, "normal")
        return true
    }

    fun decoyOn(): Boolean = active?.takeIf { it.mode == "normal" }?.let { vDecoyEnabled(recordOf(it.id), it.session) } ?: false

    fun setDecoy(secret: String?) {
        saveNow()
        val a = normal()
        val initial = ProfileData(settings = data.settings, show = emptyMap())
        putRecord(vSetDecoy(recordOf(a.id), a.session, secret, json.encodeToString(ProfileData.serializer(), initial), deviceSecret))
    }

    fun readDecoyData(): ProfileData? {
        val a = active?.takeIf { it.mode == "normal" } ?: return null
        return vReadDecoy(recordOf(a.id), a.session)?.let(::parseData)
    }

    fun writeDecoyData(d: ProfileData) {
        val a = normal()
        putRecord(vWriteDecoy(recordOf(a.id), a.session, json.encodeToString(ProfileData.serializer(), d)))
    }

    fun startPreview() {
        val a = normal()
        val d = readDecoyData() ?: return
        saveNow()
        onOtherProfile.forEach { it() }
        previewData = d
        active = a.copy(preview = true)
    }

    fun exitPreview() {
        val a = active ?: return
        if (!a.preview) return
        onOtherProfile.forEach { it() }
        previewData = null
        active = a.copy(preview = false)
    }

    fun removeActiveProfile() {
        val a = normal()
        Fingerprint.forget(ctx, a.id)
        a.session.forget()
        records.removeAll { json.decodeFromString(ProfileRecord.serializer(), it).id == a.id }
        saveRecords()
        active = null
        data = ProfileData()
    }

    // ---------- likes and playlists ----------

    fun isLiked(t: Track) = trackKey(t) in viewData.likes

    fun toggleLike(t: Track) {
        val k = trackKey(t)
        update { d -> d.copy(likes = if (k in d.likes) d.likes - k else listOf(k) + d.likes) }
    }

    fun createPlaylist(name: String, add: List<Track> = emptyList()): String {
        val id = SecureBox.randomBytes(8).joinToString("") { "%02x".format(it) }
        update { it.copy(playlists = it.playlists + Playlist(id, name.trim().ifEmpty { "New playlist" }, add.map(::trackKey))) }
        return id
    }

    /** Your playlist made from this online one, if you downloaded it here. */
    fun downloadedList(url: String): Playlist? {
        val k = listKey(url) ?: return null
        return viewData.playlists.firstOrNull { p -> p.online?.let { it.server == serverKey && listKey(it.url) == k } == true }
    }

    /** Makes the online playlist one of yours, or adds its new songs to it. The songs join as they arrive. */
    fun keepOnlineList(url: String, title: String, songs: List<OnlineSong>) {
        val mine = downloadedList(url)
        if (mine?.online == null) {
            val id = SecureBox.randomBytes(8).joinToString("") { "%02x".format(it) }
            val name = title.trim().take(80).ifEmpty { "New playlist" }
            update { it.copy(playlists = it.playlists + Playlist(id, name, online = OnlineList(url.trim(), serverKey, songs))) }
        } else {
            val online = mine.online.copy(songs = moreSongs(mine.online.songs, songs))
            update { d -> d.copy(playlists = d.playlists.map { if (it.id == mine.id) it.copy(online = online) else it }) }
        }
        fillPlaylists()
    }

    /** Puts every song that has arrived into the playlists waiting for it. */
    private fun fillPlaylists() {
        if (active == null || active?.preview == true || inDecoy || !libraryLoaded) return
        fun waits(p: Playlist) = p.online?.let { o -> o.server == serverKey && o.songs.any { it.key == null } } == true
        if (data.playlists.none(::waits)) return
        val next = data.playlists.map { p ->
            if (!waits(p)) p else fillPlaylist(p) { s -> owned.copyOf(s.url, s.title, s.artist, s.ms)?.let(::trackKey) }
        }
        if (next != data.playlists) update { it.copy(playlists = next) }
    }

    fun addToPlaylist(id: String, add: List<Track>) = update { d ->
        d.copy(playlists = d.playlists.map { if (it.id == id) it.copy(tracks = it.tracks + add.map(::trackKey)) else it })
    }

    fun removeFromPlaylist(id: String, index: Int) = update { d ->
        d.copy(playlists = d.playlists.map { if (it.id == id) it.copy(tracks = it.tracks.filterIndexed { i, _ -> i != index }) else it })
    }

    /** Deletes a playlist, and returns what puts it back in its place. */
    fun deletePlaylist(id: String): () -> Unit {
        val at = viewData.playlists.indexOfFirst { it.id == id }
        val old = viewData.playlists.getOrNull(at)
        update { d -> d.copy(playlists = d.playlists.filter { it.id != id }) }
        return {
            if (old != null) update { d ->
                if (d.playlists.any { it.id == id }) d
                else d.copy(playlists = d.playlists.toMutableList().apply { add(at.coerceAtMost(size), old) })
            }
        }
    }

    fun resolve(keys: List<String>): List<Track> {
        val prefix = "$serverKey|"
        val byId = visibleTracks.associateBy { it.id }
        return keys.mapNotNull { k -> if (k.startsWith(prefix)) byId[k.removePrefix(prefix).toLongOrNull()] else null }
    }

    private fun migrateServerKeys() {
        val id = health?.id ?: return
        val url = conn?.url ?: return
        if (active == null || active?.preview == true) return
        val from = "$url|"
        val d = data
        if (d.likes.none { it.startsWith(from) } && d.playlists.none { p -> p.tracks.any { it.startsWith(from) } }) return
        fun fix(k: String) = if (k.startsWith(from)) "$id|" + k.removePrefix(from) else k
        replace(d.copy(likes = d.likes.map(::fix).distinct(), playlists = d.playlists.map { p -> p.copy(tracks = p.tracks.map(::fix)) }))
    }

    // ---------- what decoy mode shows ----------

    private val visibleIds by derivedStateOf {
        if (!inDecoy) null else (viewData.show?.get(serverKey) ?: emptyList()).toSet()
    }

    fun albumVisible(id: Long?) = visibleIds?.let { id != null && id in it } ?: true

    val visibleAlbums by derivedStateOf { visibleIds?.let { ids -> albums.filter { it.id in ids } } ?: albums }
    /** Track keys you marked as not a song (see FILE_KINDS); they stay out of your music. */
    val notMusic by derivedStateOf { viewData.kinds.orEmpty().filterValues { it != "song" }.keys }
    /** Everything this mode may see, including files marked as not music. */
    val allVisibleTracks by derivedStateOf { visibleIds?.let { ids -> tracks.filter { it.album_id != null && it.album_id in ids } } ?: tracks }
    val visibleTracks by derivedStateOf { val off = notMusic; if (off.isEmpty()) allVisibleTracks else allVisibleTracks.filter { trackKey(it) !in off } }

    fun kindOf(t: Track): String = viewData.kinds?.get(trackKey(t)) ?: "song"

    fun setKind(t: Track, kind: String) = update { d ->
        val k = d.kinds.orEmpty().toMutableMap()
        if (kind == "song") k.remove(trackKey(t)) else k[trackKey(t)] = kind
        d.copy(kinds = k)
    }
    /** Artists you follow and their new songs (see Following.kt). */
    val following by lazy { Following(this) }
    val searchTaste by lazy { SearchTaste(this) }

    /** Your songs, to tell which songs found online you already have (see Owned.kt). */
    val owned by derivedStateOf { OwnedIndex(visibleTracks) }

    val visibleArtists by derivedStateOf {
        if (visibleIds == null) artists else {
            val ids = visibleTracks.flatMap { t -> t.allArtists.map { it.id } }.toSet() + visibleAlbums.mapNotNull { it.album_artist_id }
            artists.filter { it.id in ids }
        }
    }

    /** Your artists by name, for opening one from a song found online (see ArtistPages.kt). */
    val artistsByName by derivedStateOf { visibleArtists.reversed().associateBy { nameKey(it.name) } }
    val knownArtists by derivedStateOf { visibleArtists.map { it.name.lowercase() }.toSet() }

    fun filter(r: SearchResults) = if (visibleIds == null) r else SearchResults(
        r.tracks.filter { albumVisible(it.album_id) },
        r.albums.filter { albumVisible(it.id) },
        r.artists.filter { a -> visibleArtists.any { it.id == a.id } },
    )

    // ---------- toasts ----------

    var toast by mutableStateOf<String?>(null)
    private var toastJob: Job? = null

    /** Set when what the toast says can be undone. */
    var toastUndo by mutableStateOf<(() -> Unit)?>(null)
        private set

    fun showToast(text: String, undo: (() -> Unit)? = null) {
        toast = text
        toastUndo = undo
        toastJob?.cancel()
        toastJob = scope.launch {
            // Longer when there is something to press.
            delay(if (undo == null) 3200 else 8000)
            toast = null
            toastUndo = null
        }
    }

    fun undoFromToast() {
        val undo = toastUndo
        toastJob?.cancel()
        toast = null
        toastUndo = null
        undo?.invoke()
    }

    suspend fun <T> io(f: suspend () -> T): T = withContext(Dispatchers.IO) { f() }
}

/** Whether [awayMs] is long enough to ask for the PIN or password again. */
fun asksAgain(awayMs: Long, minutes: Int) = minutes > 0 && awayMs >= minutes * 60_000L
