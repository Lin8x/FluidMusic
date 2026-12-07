package org.fluidmusic.android.data

import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import org.fluidmusic.vault.backupCreate
import org.fluidmusic.vault.backupInspect
import org.fluidmusic.vault.backupOpen
import org.fluidmusic.vault.syncNewId
import java.time.Instant
import java.time.temporal.ChronoUnit

/** Same payload and file format as the desktop app's backups. */
@Serializable
data class BackupPayload(
    val kind: String = "fluidmusic-profile",
    val v: Int = 1,
    val created_at: Double,
    val profile: SyncedProfile,
    val data: BackupData,
)

@Serializable
data class BackupData(
    val settings: Settings,
    val likes: List<String>,
    val playlists: List<Playlist>,
    val clock: Clock? = null,
    val stations: List<SavedStation>? = null,
    val podcasts: List<PodcastSub>? = null,
    val episodes: Map<String, EpisodeProgress>? = null,
)

class Backups(private val s: AppState) {
    init {
        s.scope.launch {
            delay(15_000)
            while (isActive) {
                runCatching { backupIfDue() }
                delay(15 * 60_000L)
            }
        }
    }

    fun conf(): BackupConf? = s.data.backups

    fun setConf(f: (BackupConf) -> BackupConf) {
        if (s.active?.mode != "normal") return
        s.replace(s.data.copy(backups = f(conf() ?: BackupConf(ns = syncNewId()))))
    }

    private fun payload(): String {
        val p = s.activeProfile!!
        val d = s.data
        return json.encodeToString(
            BackupPayload.serializer(),
            BackupPayload(created_at = s.now(), profile = SyncedProfile(p.name, p.color, p.photo), data = BackupData(d.settings, d.likes, d.playlists, d.clock, d.stations ?: emptyList(), d.podcasts ?: emptyList(), d.episodes ?: emptyMap())),
        )
    }

    fun fileName(): String = Instant.now().truncatedTo(ChronoUnit.SECONDS).toString().replace(":", "-") + ".fmbackup"

    /** A backup file to save anywhere (no server needed). */
    fun createFile(): ByteArray {
        if (s.active?.mode != "normal") throw IllegalStateException("Open your normal profile to back up")
        if (conf() == null) setConf { it }
        val bytes = backupCreate(payload(), conf()!!.password, s.epoch().toULong())
        setConf { it.copy(lastBackup = s.now(), lastError = null) }
        return bytes
    }

    suspend fun backupToServer(): String {
        val a = s.syncApi ?: throw ApiException(0, "Not connected")
        if (s.active?.mode != "normal") throw IllegalStateException("Open your normal profile to back up")
        if (conf() == null) setConf { it }
        val c = conf()!!
        try {
            val name = fileName()
            a.backupPut(c.ns, name, backupCreate(payload(), c.password, s.epoch().toULong()))
            a.backupList(c.ns).drop(maxOf(1, c.keep)).forEach { a.backupDelete(c.ns, it.name) }
            setConf { it.copy(lastBackup = s.now(), lastError = null) }
            return name
        } catch (e: Exception) {
            setConf { it.copy(lastError = e.message ?: "Backup failed") }
            throw e
        }
    }

    fun open(file: ByteArray, password: String?): Pair<BackupPayload, Boolean> {
        val header = json.parseToJsonElement(backupInspect(file))
        val encrypted = header.toString().contains("\"encryption\":\"xchacha20poly1305+argon2id\"")
        val p = json.decodeFromString(BackupPayload.serializer(), backupOpen(file, password))
        return p to encrypted
    }

    fun summary(p: BackupPayload): String {
        val d = s.data
        val likes = p.data.likes.count { it !in d.likes }
        val pls = p.data.playlists.count { x -> d.playlists.none { it.id == x.id } }
        return "Would restore $pls playlist${if (pls == 1) "" else "s"}, $likes like${if (likes == 1) "" else "s"} and your settings. Nothing would be deleted."
    }

    suspend fun restore(p: BackupPayload) {
        runCatching { backupToServer() }
        val d = s.data
        val likes = d.likes + p.data.likes.filter { it !in d.likes }
        val pls = d.playlists + p.data.playlists.filter { x -> d.playlists.none { it.id == x.id } }
        val t = s.now()
        val c = d.clock ?: Clock()
        // Stations and podcasts: like likes, everything in either copy comes back.
        val st = mergeStations(d.stations ?: emptyList(), p.data.stations ?: emptyList(), emptyMap(), emptyMap())
        val pc = mergePodcasts(d.podcasts ?: emptyList(), p.data.podcasts ?: emptyList(), emptyMap(), emptyMap())
        val stClock = c.stations ?: emptyMap()
        val pcClock = c.podcasts ?: emptyMap()
        s.replace(
            d.copy(
                likes = likes, playlists = pls, settings = p.data.settings,
                clock = Clock(
                    c.likes + likes.filter { (c.likes[it] ?: 0.0) <= 0 }.associateWith { t },
                    c.playlists + pls.associate { it.id to maxOf(c.playlists[it.id] ?: 0.0, t) },
                    t,
                    stClock + st.list.filter { (stClock[it.uuid] ?: 0.0) <= 0 }.associate { it.uuid to t },
                    pcClock + pc.list.filter { (pcClock[it.feed] ?: 0.0) <= 0 }.associate { it.feed to t },
                ),
                stations = st.list, podcasts = pc.list, episodes = mergeEpisodes(d.episodes, p.data.episodes),
            ),
        )
        s.showToast("Restored. Your current data was backed up first, just in case.")
    }

    suspend fun backupIfDue() {
        val c = conf() ?: return
        if (c.schedule == "Off" || s.active?.mode != "normal") return
        val every = if (c.schedule == "Daily") 86_400_000.0 else 7 * 86_400_000.0
        if (c.lastBackup != null && s.now() - c.lastBackup < every) return
        runCatching { backupToServer() }
    }
}
