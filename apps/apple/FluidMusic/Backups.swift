import Foundation
import FluidVault

/// Same payload and file format as the desktop and Android apps' backups.
struct BackupPayload: Codable {
    var kind = "fluidmusic-profile"
    var v = 1
    var created_at: Double
    var profile: SyncedProfile
    var data: BackupData
}

struct BackupData: Codable {
    var settings: Settings
    var likes: [String]
    var playlists: [Playlist]
    var clock: Clock?
    var stations: [SavedStation]?
    var podcasts: [PodcastSub]?
    var episodes: [String: EpisodeProgress]?
}

@MainActor
final class BackupEngine {
    private let app: AppModel

    init(app: AppModel) {
        self.app = app
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 15_000_000_000)
            while true {
                await self?.backupIfDue()
                try? await Task.sleep(nanoseconds: 15 * 60_000_000_000)
            }
        }
    }

    var conf: BackupConf? { app.data.backups }

    func setConf(_ f: (inout BackupConf) -> Void) {
        guard app.active?.mode == "normal" else { return }
        var c = conf ?? BackupConf(ns: (try? syncNewId()) ?? UUID().uuidString)
        f(&c)
        var d = app.data
        d.backups = c
        app.replace(d)
    }

    private func payload() -> String {
        let p = app.activeProfile
        let d = app.data
        return JSON.encode(BackupPayload(
            created_at: app.now(),
            profile: SyncedProfile(name: p?.name ?? "", color: p?.color ?? "#5E5CE6", photo: p?.photo),
            data: BackupData(settings: d.settings, likes: d.likes, playlists: d.playlists, clock: d.clock,
                             stations: d.stations ?? [], podcasts: d.podcasts ?? [], episodes: d.episodes ?? [:])
        ))
    }

    func fileName() -> String {
        let f = ISO8601DateFormatter()
        return f.string(from: Date()).replacingOccurrences(of: ":", with: "-") + ".fmbackup"
    }

    /// A backup file to save anywhere (no server needed).
    func createFile() throws -> Data {
        guard app.active?.mode == "normal" else { throw ApiError(status: 0, message: "Open your normal profile to back up") }
        if conf == nil { setConf { _ in } }
        guard let c = conf else { throw ApiError(status: 0, message: "Backups aren't set up") }
        let data = try backupCreate(payload: payload(), password: c.password, now: app.epoch())
        setConf { $0.lastBackup = app.now(); $0.lastError = nil }
        return data
    }

    @discardableResult
    func backupToServer() async throws -> String {
        guard let a = app.syncApi, app.active?.mode == "normal" else { throw ApiError(status: 0, message: "Open your normal profile to back up") }
        if conf == nil { setConf { _ in } }
        guard let c = conf else { throw ApiError(status: 0, message: "Backups aren't set up") }
        do {
            let name = fileName()
            try await a.backupPut(c.ns, name: name, data: try backupCreate(payload: payload(), password: c.password, now: app.epoch()))
            for old in try await a.backupList(c.ns).dropFirst(max(1, c.keep)) {
                try await a.backupDelete(c.ns, name: old.name)
            }
            setConf { $0.lastBackup = app.now(); $0.lastError = nil }
            return name
        } catch {
            setConf { $0.lastError = (error as? ApiError)?.message ?? "Backup failed" }
            throw error
        }
    }

    func open(_ file: Data, password: String?) throws -> BackupPayload {
        let plain = try backupOpen(file: file, password: password)
        guard let p = JSON.decode(BackupPayload.self, plain), p.kind == "fluidmusic-profile" else { throw VaultError.NotABackup }
        return p
    }

    func summary(_ p: BackupPayload) -> String {
        let d = app.data
        let likes = p.data.likes.filter { !d.likes.contains($0) }.count
        let pls = p.data.playlists.filter { x in !d.playlists.contains { $0.id == x.id } }.count
        return "Would restore \(pls) playlist\(pls == 1 ? "" : "s"), \(likes) like\(likes == 1 ? "" : "s") and your settings. Nothing would be deleted."
    }

    func restore(_ p: BackupPayload) async {
        _ = try? await backupToServer()
        var d = app.data
        let t = app.now()
        let newLikes = p.data.likes.filter { !d.likes.contains($0) }
        d.likes += newLikes
        for pl in p.data.playlists where !d.playlists.contains(where: { $0.id == pl.id }) { d.playlists.append(pl) }
        var c = d.clock ?? Clock()
        for k in d.likes where (c.likes[k] ?? 0) <= 0 { c.likes[k] = t }
        for pl in d.playlists { c.playlists[pl.id] = max(c.playlists[pl.id] ?? 0, t) }
        c.settings = t
        // Stations and podcasts: like likes, everything in either copy comes back.
        let st = mergeKeyed(d.stations ?? [], p.data.stations ?? [], [:], [:])
        let pc = mergeKeyed(d.podcasts ?? [], p.data.podcasts ?? [], [:], [:])
        for x in st.list where (c.stations[x.uuid] ?? 0) <= 0 { c.stations[x.uuid] = t }
        for x in pc.list where (c.podcasts[x.feed] ?? 0) <= 0 { c.podcasts[x.feed] = t }
        d.stations = st.list
        d.podcasts = pc.list
        d.episodes = mergeEpisodes(d.episodes, p.data.episodes)
        d.settings = p.data.settings
        d.clock = c
        app.replace(d)
        app.showToast("Restored. Your current data was backed up first, just in case.")
    }

    func backupIfDue() async {
        guard let c = conf, c.schedule != "Off", app.active?.mode == "normal" else { return }
        let every = c.schedule == "Daily" ? 86_400_000.0 : 7 * 86_400_000.0
        if let last = c.lastBackup, app.now() - last < every { return }
        _ = try? await backupToServer()
    }
}
