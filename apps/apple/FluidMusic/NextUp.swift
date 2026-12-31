import Foundation

// What plays when the queue runs out, so Next always has a song: similar songs
// you already have, a new one your server downloads in the background, or the
// queue again from the start. Each can be turned off in Settings › Playback.
// The same rules as the desktop app's nextUp.ts and Android's NextUp.kt.

private func genreKey(_ t: Track) -> String? {
    let g = t.genre?.split(whereSeparator: { ",;/".contains($0) }).first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
    return g?.isEmpty == false ? g : nil
}

/// Songs you have to go on with after `t`, best first: the same artist or
/// genre from a playlist `t` is in, then from the whole library, then the rest
/// of those playlists, then anything. Mixed within each group.
func goOnWith(_ t: Track, library: [Track], inPlaylist: (Track) -> Bool, mix: ([Track]) -> [Track] = { $0.shuffled() }) -> [Track] {
    let by = Set(t.artistNames)
    let genre = genreKey(t)
    var groups: [[Track]] = [[], [], [], []]
    for x in library where x.id != t.id {
        let alike = x.artistNames.contains { by.contains($0) } || (genre != nil && genreKey(x) == genre)
        let listed = inPlaylist(x)
        groups[alike ? (listed ? 0 : 1) : (listed ? 2 : 3)].append(x)
    }
    return groups.flatMap { mix($0) }
}

/// The play order after a song is put in the list at `at`, `pos`th to play.
func orderWith(_ order: [Int], at: Int, pos: Int) -> [Int] {
    var out = order.map { $0 >= at ? $0 + 1 : $0 }
    out.insert(at, at: min(max(0, pos), out.count))
    return out
}

/// A song's name for comparing: without "(Official Video)" and the like, or the artist in front.
func plainTitle(_ title: String, artist: String) -> String {
    var t = title.replacingOccurrences(of: "\\s*[(\\[].*?[)\\]]", with: "", options: .regularExpression)
    if let r = t.range(of: " - "), artistNameKey(String(t[..<r.lowerBound])) == artistNameKey(artist) { t = String(t[r.upperBound...]) }
    return artistNameKey(t)
}

/// The first YouTube result that's a song by `artist` and not one of `mine` (their titles) or `tried` (video ids).
func firstNewSong(_ artist: String, _ hits: [ExternalHit], mine: [String], tried: Set<String> = []) -> ExternalHit? {
    let key = artistNameKey(artist)
    let have = Set(mine.map { plainTitle($0, artist: artist) })
    let notSong = "\\b(full album|cover|reaction|reacts?|interview|podcast|tutorial|lesson|karaoke|1 hour|playlist)\\b"
    return hits.first { h in
        guard h.service == ServiceIds.youtube, !tried.contains(h.id) else { return false }
        if let d = h.duration_ms, d < 60_000 || d > 600_000 { return false }
        if h.title.range(of: notSong, options: [.regularExpression, .caseInsensitive]) != nil { return false }
        let by = " \(artistNameKey(h.artist ?? "")) ".contains(" \(key) ") || "\(artistNameKey(h.title)) ".hasPrefix("\(key) ")
        return by && !have.contains(plainTitle(h.title, artist: artist))
    }
}

/// Has your server download a song you don't have, by the same or a similar
/// artist, to play when the queue runs out. Only artist names leave, through
/// your server, and every lookup is in the Privacy log.
@MainActor
final class NextSong {
    private unowned let app: AppModel
    private var busy = false

    init(app: AppModel) { self.app = app }

    /// Downloads run on a server: a library on this device has none.
    private var may: Bool {
        app.settings.nextDownload && app.canManage && app.conn?.local != true && app.api != nil && Net.shared.internet
    }

    /// Starts looking. `ready` gets the song once it's in your library, or nil
    /// when it didn't work. One at a time: returns false, without calling
    /// `ready`, when one is on its way or downloads aren't possible.
    func download(like t: Track, starting: @escaping @MainActor (String) -> Void, ready: @escaping @MainActor (Track?) -> Void) -> Bool {
        guard !busy, may, app.ytReady != false else { return false }
        busy = true
        Task {
            let song = await fetch(t, starting)
            busy = false
            ready(song)
        }
        return true
    }

    private func fetch(_ t: Track, _ starting: @MainActor (String) -> Void) async -> Track? {
        if app.ytReady == nil { await app.checkDownloader() }
        guard app.ytReady == true, let api = app.api, let artist = t.artistNames.first else { return nil }
        let server = app.conn?.url
        let tried = ((try? await api.siteDownloads())?.jobs ?? []).map(\.url)
        var hit = await look(artist, api, tried)
        if hit == nil, request(artist) != nil, let r = try? await api.externalSimilar(SimilarRequest(artists: [artist], skip: [artist])) {
            app.logLookups(r.lookups)
            for x in r.artists.prefix(3) where hit == nil { hit = await look(x.name, api, tried) }
        }
        guard let hit, may, app.conn?.url == server, (try? await api.startSiteDownload(hit.url, video: false)) != nil else { return nil }
        starting(hit.title)
        return await arrival(hit, api)
    }

    private func request(_ name: String) -> ExternalRequest? {
        guard var r = app.settings.externalRequest(name), r.youtube else { return nil }
        r.spotify = nil
        r.soundcloud = nil
        return r
    }

    private func look(_ name: String, _ api: Api, _ tried: [String]) async -> ExternalHit? {
        guard let req = request(name), let r = try? await api.externalSearch(req) else { return nil }
        app.logLookups(r.lookups)
        let key = artistNameKey(name)
        let mine = app.visibleTracks.filter { $0.artistNames.contains { artistNameKey($0) == key } }.compactMap(\.title)
        let had = tried + app.visibleTracks.compactMap(\.source)
        return firstNewSong(name, r.results, mine: mine, tried: Set(r.results.map(\.id).filter { id in had.contains { $0.contains(id) } }))
    }

    /// Waits for the download to be a song in the library: nil if it fails, is stopped or takes too long.
    private func arrival(_ hit: ExternalHit, _ api: Api) async -> Track? {
        var done = 0
        for _ in 0..<450 {
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            if let t = app.visibleTracks.first(where: { $0.source?.contains(hit.id) == true }) { return t }
            // The server didn't answer this time: ask again.
            guard let jobs = (try? await api.siteDownloads())?.jobs else { continue }
            guard let job = jobs.first(where: { $0.url.contains(hit.id) }), job.state != "failed" else { return nil }
            // Done, but the library hasn't listed it yet: read it again and give it a moment.
            if job.state == "done" {
                if done % 10 == 0 { app.refreshLibrary() }
                done += 1
                if done > 30 { return nil }
            }
        }
        return nil
    }
}
