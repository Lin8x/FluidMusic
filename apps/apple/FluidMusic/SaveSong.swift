import Foundation
import Observation

// Saving a song that isn't in your library yet, from wherever you see it. The
// same rules as the desktop app's saveSong.ts: YouTube and SoundCloud songs go
// through your server's downloader, songs from free music sites and plugins
// are saved by the server straight away.

enum SaveWay: Equatable {
    /// With the server's downloader, from the song's page.
    case site(service: String, url: String)
    case free(id: String)
}

/// How a song online is saved, or nil when it can't be (your own songs, radio, podcasts, Spotify).
func saveWay(_ t: Track) -> SaveWay? {
    guard let e = t.external else { return nil }
    // "yt-<video>" plays from YouTube; "info-<service>-<id>" is a search result shown in Song info.
    let service: String
    if e.id.hasPrefix("yt-") {
        service = ServiceIds.youtube
    } else if e.id.hasPrefix("info-") {
        service = String(e.id.dropFirst(5).prefix { $0 != "-" })
    } else {
        return .free(id: e.id)
    }
    guard let page = e.page, service == ServiceIds.youtube || service == ServiceIds.soundcloud else { return nil }
    return .site(service: service, url: page)
}

/// The same page however its address is written: a YouTube video's id, or host and path.
func sourceKey(_ url: String?) -> String? {
    // A song or playlist from an import that has no page of its own (Bring.swift).
    if let url, let kind = ["find:", "none:", "import:"].first(where: { url.hasPrefix($0) }) { return url.dropFirst(kind.count).lowercased() }
    guard let url, let u = URLComponents(string: url.trimmingCharacters(in: .whitespaces)), var host = u.host?.lowercased() else { return nil }
    for p in ["www.", "m.", "music."] where host.hasPrefix(p) {
        host = String(host.dropFirst(p.count))
        break
    }
    let seg = u.path.split(separator: "/").map(String.init)
    var id: String?
    if host == "youtu.be" {
        id = seg.first
    } else if host.hasSuffix("youtube.com") || host.hasSuffix("youtube-nocookie.com") {
        id = u.queryItems?.first { $0.name == "v" }?.value
        if id == nil, seg.count > 1, ["shorts", "embed", "live", "v"].contains(seg[0]) { id = seg[1] }
    }
    if let id, id.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) != nil { return "youtube:\(id)" }
    return ([host] + seg).joined(separator: "/").lowercased()
}

/// Your copy of a song online, if you have one: from the same page, or the same song by the same artist.
func ownedCopy(_ t: Track, in library: [Track]) -> Track? {
    if let key = sourceKey(t.external?.page), let same = library.first(where: { $0.source != nil && sourceKey($0.source) == key }) { return same }
    let names = Set([songKey(t.displayTitle), songKey(songName(t.displayTitle))])
    return library.first { mine in
        guard let by = mine.artist ?? mine.album_artist, foundIsBy(by, artist: t.artist, title: t.displayTitle), names.contains(songKey(mine.displayTitle)) else { return false }
        return mine.duration_ms <= 0 || t.duration_ms <= 0 || abs(mine.duration_ms - t.duration_ms) <= 45_000
    }
}

/// Where saving a song stands, and what its button says.
enum SaveState: Equatable {
    case new, failed, off, saved, have
    case saving(Int)

    var done: Bool { self == .saved || self == .have }
    var busy: Bool { if case .saving = self { true } else { false } }
    var label: String {
        switch self {
        case .new, .off: "Save song"
        case .failed: "Try saving again"
        case let .saving(pct): pct > 0 ? "Saving \(pct)%" : "Saving…"
        case .saved: "Saved"
        case .have: "In your library"
        }
    }
}

/// For a song from YouTube or SoundCloud. `ready` is nil until the server has said whether its downloader is on.
func siteSaveState(_ url: String, jobs: [SiteJob], have: Bool, ready: Bool?) -> SaveState? {
    let key = sourceKey(url)
    // A saved video is not the song, so only the song's own download counts.
    let j = jobs.first { !$0.video && ($0.url == url || (key != nil && sourceKey($0.url) == key)) }
    if let j, j.live { return .saving(Int(j.progress)) }
    if j?.state == "done" { return j?.duplicate == true ? .have : .saved }
    if have { return .have }
    guard let ready else { return nil }
    if !ready { return .off }
    return j?.state == "failed" ? .failed : .new
}

@MainActor
@Observable
final class SongSaves {
    private(set) var jobs: [SiteJob] = []
    /// The downloads are stopped for now. Nil on a server that can't do that.
    private(set) var paused: Bool?
    /// Songs from free music sites being saved now, and the ones saved since the app opened, by their id.
    private var saving: Set<String> = []
    private var saved: Set<String> = []
    /// Songs online you already have, by their id.
    private var have: Set<String> = []
    @ObservationIgnored private var following = false
    @ObservationIgnored private var asking = false

    /// How saving this song stands, or nil when there's nothing to offer.
    func state(_ app: AppModel, _ t: Track) -> SaveState? {
        // Only whoever manages the library can add songs to it.
        guard app.canManage, app.api != nil, let way = saveWay(t), let id = t.external?.id else { return nil }
        switch way {
        case let .site(_, url): return siteSaveState(url, jobs: jobs, have: have.contains(id), ready: app.ytReady)
        case let .free(id):
            if saving.contains(id) { return .saving(0) }
            if saved.contains(id) { return .saved }
            return have.contains(id) ? .have : .new
        }
    }

    /// Finds out whether you have this song, and whether the server can save it. Run when it comes into view.
    func look(_ app: AppModel, _ t: Track) async {
        guard app.canManage, let way = saveWay(t), let id = t.external?.id else { return }
        if ownedCopy(t, in: app.visibleTracks) != nil { have.insert(id) } else { have.remove(id) }
        if case .site = way, app.ytReady == nil, !asking {
            asking = true
            await app.checkDownloader()
            asking = false
        }
    }

    func save(_ app: AppModel, _ t: Track, video: Bool = false) {
        guard let api = app.api, let way = saveWay(t) else { return }
        switch way {
        case let .site(_, url):
            guard app.ytReady != false else {
                app.showToast("To save songs from YouTube and SoundCloud, turn on the YouTube downloader on your server (Settings › Services on your computer).")
                return
            }
            Task {
                do {
                    try await api.startSiteDownload(url, video: video)
                    await app.goOn()
                    app.showToast(video ? "Downloading the video…" : "Downloading the song…")
                    await follow(app)
                } catch {
                    app.showToast(error.localizedDescription)
                }
            }
        case let .free(id):
            guard !saving.contains(id), !saved.contains(id) else { return }
            saving.insert(id)
            Task {
                defer { saving.remove(id) }
                do {
                    let duplicate = try await api.saveFound(id)
                    saved.insert(id)
                    app.showToast(duplicate ? "“\(t.displayTitle)” is already in your library" : "Saved “\(t.displayTitle)” to your music folder")
                    app.refreshLibrary()
                } catch {
                    switch (error as? ApiError)?.status {
                    case 404: app.showToast("That song's link has expired. Search for it again to save it.")
                    case 409: app.showToast("Add a music folder first, in Settings › Library.")
                    default: app.showToast("Couldn't save “\(t.displayTitle)”: \(error.localizedDescription)")
                    }
                }
            }
        }
    }

    /// Stops the downloads for now, or goes on with them.
    func pause(_ app: AppModel, _ on: Bool) async {
        do {
            try await app.api?.pauseSiteDownloads(on)
            paused = on
            watch(app)
        } catch {
            app.showToast(error.localizedDescription)
        }
    }

    /// Takes every download still to come off the list.
    func cancelRest(_ app: AppModel) async {
        do {
            try await app.api?.removeSiteDownloads(failed: false)
            jobs.removeAll(where: \.live)
            app.showToast("Took them off the list")
        } catch {
            app.showToast(error.localizedDescription)
        }
    }

    /// Follows the server's downloads, unless that's already happening.
    func watch(_ app: AppModel) { Task { await follow(app) } }

    /// Watches the server's downloads until the last one has finished.
    private func follow(_ app: AppModel) async {
        guard !following else { return }
        following = true
        defer { following = false }
        var missed = 0
        while missed < 5, let api = app.api {
            if let r = try? await api.siteDownloads() {
                let new = r.jobs
                missed = 0
                paused = r.paused
                let before = Set(jobs.filter(\.live).map(\.id))
                jobs = new
                if new.contains(where: { $0.state == "done" && before.contains($0.id) }) { app.refreshLibrary() }
                if r.paused == true || !new.contains(where: \.live) { return }
            } else {
                missed += 1
            }
            try? await Task.sleep(nanoseconds: 1_500_000_000)
        }
    }
}
