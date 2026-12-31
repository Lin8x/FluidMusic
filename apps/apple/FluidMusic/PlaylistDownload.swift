import Foundation

// Downloading a whole playlist found online with one press: your server saves
// its songs, and they become a playlist of yours with the same name. Songs
// join it as they arrive, in the online playlist's order, also when the app
// was closed meanwhile, because the playlist itself remembers which songs it's
// waiting for. The same rules as the desktop app's playlistDownload.ts.

struct OnlineList: Codable, Equatable {
    var url: String
    /// The server its songs are saved on (AppModel.serverKey).
    var server: String
    /// Its songs, in order.
    var songs: [OnlineSong] = []
    /// Finding its songs on YouTube was stopped for now.
    var paused: Bool?
}

/// A song of an online playlist: what to look for until it's in the library, then its track key.
struct OnlineSong: Codable, Hashable {
    var url: String
    var title: String?
    var artist: String?
    var ms: Int64?
    var key: String?
}

/// The same playlist however its address is written: a YouTube playlist's id, or the address without query.
func listKey(_ url: String) -> String? {
    guard let u = URLComponents(string: url.trimmingCharacters(in: .whitespaces)), let host = u.host?.lowercased() else { return sourceKey(url) }
    let youtube = ["youtube.com", "youtu.be"].contains { host == $0 || host.hasSuffix(".\($0)") }
    if youtube, let id = u.queryItems?.first(where: { $0.name == "list" })?.value, !id.isEmpty { return "youtube:list:\(id)" }
    return sourceKey(url)
}

/// What to look for once the songs arrive: the pages being saved, with the names when they're known.
func songsToGet(_ urls: [String], hits: [ExternalHit]) -> [OnlineSong] {
    let named = Dictionary(hits.map { (sourceKey($0.url), $0) }, uniquingKeysWith: { a, _ in a })
    return urls.map { u in
        guard let h = named[sourceKey(u)] else { return OnlineSong(url: u) }
        return OnlineSong(url: u, title: h.title, artist: h.artist, ms: h.duration_ms)
    }
}

/// Puts the songs that have arrived into the playlist, each after the one
/// before it online. A song that was already put in isn't put back when you
/// take it out.
func fillPlaylist(_ p: Playlist, find: (OnlineSong) -> String?) -> Playlist {
    guard var online = p.online else { return p }
    var tracks = p.tracks
    for i in online.songs.indices where online.songs[i].key == nil {
        guard let key = find(online.songs[i]) else { continue }
        online.songs[i] = OnlineSong(url: online.songs[i].url, key: key)
        if tracks.contains(key) { continue }
        var at = 0
        for s in online.songs[..<i].reversed() {
            if let k = s.key, let n = tracks.firstIndex(of: k) {
                at = n + 1
                break
            }
        }
        tracks.insert(key, at: at)
    }
    var out = p
    out.tracks = tracks
    out.online = online
    return out
}

/// Adds songs an online playlist got since it was first downloaded.
func moreSongs(_ old: [OnlineSong], _ now: [OnlineSong]) -> [OnlineSong] {
    let have = Set(old.map { sourceKey($0.url) })
    return old + now.filter { !have.contains(sourceKey($0.url)) }
}

/// How far a downloaded playlist is.
struct ListProgress: Equatable {
    var have: Int
    var total: Int
    /// Songs of it are downloading or waiting their turn.
    var live: Bool
}

func listProgress(_ p: Playlist, server: String, jobs: [SiteJob]) -> ListProgress? {
    guard let online = p.online, online.server == server else { return nil }
    let waiting = Set(online.songs.filter { $0.key == nil }.map { sourceKey($0.url) })
    // One that just finished shows up in the library in a moment.
    let live = jobs.contains { $0.state != "failed" && !$0.video && $0.duplicate != true && waiting.contains(sourceKey($0.url)) }
    return ListProgress(have: online.songs.filter { $0.key != nil }.count, total: online.songs.count, live: live)
}

/// Finds your copies of many songs at once: by the page they came from, or by name and artist.
struct OwnedSongs {
    private var bySource: [String: Track] = [:]
    private var byName: [String: [Track]] = [:]

    init(_ library: [Track]) {
        for t in library {
            if t.source != nil, let k = sourceKey(t.source), bySource[k] == nil { bySource[k] = t }
            byName[songKey(t.displayTitle), default: []].append(t)
        }
    }

    func copy(of s: OnlineSong) -> Track? {
        if let k = sourceKey(s.url), let t = bySource[k] { return t }
        guard let title = s.title else { return nil }
        for name in [title, songName(title)] {
            let hit = byName[songKey(name)]?.first { mine in
                guard let by = mine.artist ?? mine.album_artist, foundIsBy(by, artist: s.artist, title: title) else { return false }
                guard let ms = s.ms, ms > 0, mine.duration_ms > 0 else { return true }
                return abs(mine.duration_ms - ms) <= 45_000
            }
            if let hit { return hit }
        }
        return nil
    }
}

extension AppModel {
    /// Your playlist made from this online one, if you downloaded it here.
    func downloadedList(_ url: String) -> Playlist? {
        guard let k = listKey(url) else { return nil }
        return viewData.playlists.first { p in p.online.map { $0.server == serverKey && listKey($0.url) == k } ?? false }
    }

    /// Makes the online playlist one of yours, or adds its new songs to it. The songs join as they arrive.
    func keepOnlineList(_ url: String, title: String, songs: [OnlineSong]) {
        let mine = downloadedList(url)
        let server = serverKey
        let id = mine?.id ?? createPlaylist(String(title.prefix(80)))
        update { d in
            var c = d
            guard let i = c.playlists.firstIndex(where: { $0.id == id }) else { return c }
            if let old = c.playlists[i].online {
                c.playlists[i].online?.songs = moreSongs(old.songs, songs)
            } else {
                c.playlists[i].online = OnlineList(url: url, server: server, songs: songs)
            }
            return c
        }
        fillPlaylists()
    }

    /// Puts every song that has arrived into the playlists waiting for it.
    func fillPlaylists() {
        guard let a = active, !a.preview, !inDecoy, libraryLoaded else { return }
        let server = serverKey
        func waits(_ p: Playlist) -> Bool { p.online.map { o in o.server == server && o.songs.contains { $0.key == nil } } ?? false }
        let before = viewData.playlists
        guard before.contains(where: waits) else { return }
        let owned = OwnedSongs(visibleTracks)
        let next = before.map { p in waits(p) ? fillPlaylist(p) { s in owned.copy(of: s).map { trackKey($0) } } : p }
        guard next != before else { return }
        update { d in
            var c = d
            c.playlists = next
            return c
        }
    }

    /// Downloads every song of a playlist through your server, and makes it a playlist of yours.
    func downloadPlaylist(_ url: String, title: String? = nil, hits: [ExternalHit] = []) async {
        guard let api else { return }
        do {
            let r = try await api.startPlaylistDownload(url)
            if r.album != nil {
                // One you turned into an album gets its new songs there.
                refreshLibrary(quiet: true)
            } else if let jobs = r.jobs { keepOnlineList(url, title: title ?? r.title ?? "", songs: songsToGet(jobs.map(\.url), hits: hits)) }
            await goOn()
            showToast(r.toast)
            saves.watch(self)
        } catch {
            showToast(error.localizedDescription)
        }
    }
}
