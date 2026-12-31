import Foundation
import Observation

// Songs your server is downloading from YouTube, SoundCloud and other sites
// (server/src/downloader.rs). This device doesn't run those downloads: it
// shows how they're going in Your Library, and can stop them.

/// One download on your server.
struct SiteJob: Codable, Identifiable, Equatable {
    let id: String
    var url: String
    var video: Bool
    /// queued, running, done or failed.
    var state: String
    /// 0 to 100 while running.
    var progress: Double
    var title: String?
    var error: String?
    /// You already had the song, so it wasn't downloaded again. Older servers don't say.
    var duplicate: Bool?
    /// The song asked for by name; `url` is empty until it's found.
    var wanted: SongToGet?

    var name: String { title ?? wanted?.title ?? url }
    var live: Bool { state == "queued" || state == "running" }
    var line: String {
        switch state {
        case "queued": "Waiting…"
        case "running": url.isEmpty ? "Finding it…" : progress > 0 ? "\(Int(progress))%" : "Starting…"
        case "done": "Saved"
        default: error ?? "Didn't work"
        }
    }
}

struct SiteJobs: Codable { var jobs: [SiteJob] }

/// A song to download with others: from its page, or found by its name.
struct SongToGet: Codable, Equatable {
    var title: String
    var artist: String?
    var ms: Int64?
    /// Its page on YouTube or SoundCloud, when that's known.
    var url: String?
    /// Its page in an artist's catalogue.
    var page: String?
}

struct SongsRequest: Codable { var songs: [SongToGet] }

/// Several downloads started on your server.
struct SongsStart: Codable {
    var count: Int
    var already: Int
    var jobs: [SiteJob]
    var lookups: [Lookup]
}

/// The most songs one press downloads (server downloader.rs, SONGS_MAX).
let songsMax = 1000

/// What the message says when several songs start downloading.
func songsLine(_ count: Int, already: Int) -> String {
    if count == 0 { return already == 0 ? "Those songs are already downloading" : "You already have those songs" }
    let skipped = already > 0 ? " (\(already) you already have \(already == 1 ? "is" : "are") skipped)" : ""
    return "Downloading \(songCount(count))\(skipped)…"
}

extension ExternalHit {
    /// Whether your server can download it.
    var canSave: Bool { service == ServiceIds.youtube || service == ServiceIds.soundcloud }
    var pickKey: String { "\(service):\(id)" }
    var toGet: SongToGet? { canSave ? SongToGet(title: title, artist: artist, ms: duration_ms, url: url) : nil }
}

extension AppModel {
    /// Whether songs can be downloaded from here at all; turning the downloader on may still be needed.
    var canDownload: Bool { canManage && ytReady != nil }

    /// False, and says where to turn it on, when the downloader is off.
    func downloaderOn() -> Bool {
        if ytReady == true { return true }
        showToast("Turn on the YouTube downloader on your server first (Settings › Services on your computer).")
        return false
    }

    /// Downloads several songs, one after the other. The ones without a page are found by name when their turn comes. True when they started.
    func downloadSongs(_ songs: [SongToGet]) async -> Bool {
        guard let api, !songs.isEmpty else { return false }
        do {
            let r = try await api.startSongsDownload(Array(songs.prefix(songsMax)))
            logLookups(r.lookups)
            showToast(songsLine(r.count, already: r.already))
            saves.watch(self)
            return true
        } catch {
            let status = (error as? ApiError)?.status
            showToast(status == 404 || status == 405 ? "Your server needs an update before it can download several songs at once." : error.localizedDescription)
            return false
        }
    }
}

/// A playlist download started on your server: each song is its own download.
struct PlaylistStart: Codable, Equatable {
    var title: String?
    var count: Int
    var already: Int
    /// How many songs the playlist has, when that's known (servers from 0.34).
    var total: Int?
    /// In the playlist's order.
    var jobs: [SiteJob]?
    /// The album its songs go on, when you turned this playlist into one.
    var album: PlaylistAlbum?

    var toast: String {
        let name = title.map { "“\($0)”" } ?? "the playlist"
        let all = (total ?? 0) <= count
        let todo = count - already
        if todo == 0 { return "You already have \(all ? "every song" : "the first \(count) songs") in \(name)" }
        return "Downloading \(todo) song\(todo == 1 ? "" : "s") from \(name)" + (all ? "" : ", from its first \(count)") + (already > 0 ? " (\(already) you already have are skipped)" : "") + "…"
    }
}

/// What Your Library shows above your songs: the download running now, the
/// ones waiting in the order they'll run, then the ones that didn't work.
/// Finished ones are songs in the list by then. The server lists the newest first.
func pendingJobs(_ jobs: [SiteJob]) -> [SiteJob] {
    ["running", "queued", "failed"].flatMap { s in jobs.filter { $0.state == s }.reversed() }
}

@MainActor
@Observable
final class SiteDownloads {
    private(set) var jobs: [SiteJob] = []

    /// Follows the server's downloads until the screen goes away: often while
    /// something is downloading, now and then otherwise.
    func follow(_ app: AppModel) async {
        while !Task.isCancelled {
            await load(app)
            let wait: UInt64 = jobs.contains(where: \.live) ? 1_500_000_000 : 15_000_000_000
            try? await Task.sleep(nanoseconds: wait)
        }
    }

    func load(_ app: AppModel) async {
        guard app.canManage, let api = app.api else {
            jobs = []
            return
        }
        // Older servers, and a library on this device, have none.
        let new = (try? await api.siteDownloads()) ?? []
        guard !Task.isCancelled else { return }
        let before = Set(jobs.filter(\.live).map(\.id))
        jobs = new
        // Each song shows up as it finishes.
        if new.contains(where: { $0.state == "done" && before.contains($0.id) }) { app.refreshLibrary() }
    }

    /// Stops a download that hasn't finished, or takes a failed one off the list.
    func remove(_ app: AppModel, _ j: SiteJob) async {
        do {
            try await app.api?.removeSiteDownload(j.id)
            jobs.removeAll { $0.id == j.id }
            if j.live { app.showToast("Download stopped") }
        } catch {
            app.showToast(error.localizedDescription)
        }
    }

    /// Stops every download still to come, or clears the failed ones.
    func removeAll(_ app: AppModel, failed: Bool) async {
        do {
            try await app.api?.removeSiteDownloads(failed: failed)
            if !failed { app.showToast("Downloads stopped") }
        } catch {
            app.showToast(error.localizedDescription)
        }
        await load(app)
    }

    /// Starts a failed download again, in place of the failed one.
    func retry(_ app: AppModel, _ j: SiteJob) async {
        do {
            if let w = j.wanted, j.url.isEmpty {
                guard await app.downloadSongs([w]) else { return }
            } else {
                try await app.api?.startSiteDownload(j.url, video: j.video)
            }
            try await app.api?.removeSiteDownload(j.id)
        } catch {
            app.showToast(error.localizedDescription)
        }
        await load(app)
    }
}
