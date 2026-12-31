import Foundation

// Bringing playlists over from other apps: a link or an export file becomes
// playlists of yours straight away. Songs you own play from your library, and
// the rest are found on YouTube a few at a time while the playlist is open.
// Nothing is downloaded or saved by importing. The same rules as the desktop
// app's bring.ts.

struct ImportItem: Codable, Equatable {
    var title: String
    var artist: String?
    var album: String?
    /// The song's own page, when the export or the playlist has it.
    var url: String?
    var ms: Int64?
    /// The matching song in this library, if one was found.
    var track_id: Int64?
    var how: String?
    /// The day it was added to the playlist (2024-05-31), when the file says.
    var added: String?
}

struct ImportPlaylist: Codable, Equatable {
    var name: String
    var items: [ImportItem] = []
    /// The service's own player, for a playlist that only plays there.
    var player: String?
}

struct ImportResult: Codable, Equatable {
    var format: String
    var playlists: [ImportPlaylist] = []
    var likes: [ImportItem] = []
}

/// A song to find on YouTube.
struct WantedSong: Codable, Equatable {
    var title: String
    var artist: String?
    var ms: Int64?
    var url: String?
}

/// What was found: nil when nothing fits.
struct FoundSongs: Codable {
    var songs: [ExternalHit?]
    var lookups: [Lookup]?
}

// MARK: - The risks people accept once

/// Goes up when the text changes in a way people need to see again.
let risksVersion = 1

/// The text accepted (`v`) and when (`at`, in milliseconds).
struct RisksAccepted: Codable, Equatable {
    var v: Int
    var at: Int64
}

extension Settings {
    var risksAccepted: Bool { (importAccepted?.v ?? 0) >= risksVersion }
}

// MARK: - Songs that aren't found yet

/// Written the way the other apps do (JavaScript's encodeURIComponent), so synced playlists match.
func encodePart(_ s: String) -> String {
    let plain = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
    return s.addingPercentEncoding(withAllowedCharacters: plain) ?? s
}

private func nameOf(_ title: String?, _ artist: String?) -> String {
    encodePart([artist, title].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " - "))
}

/// The YouTube video a song plays from.
func videoId(_ url: String?) -> String? {
    guard let k = sourceKey(url), k.hasPrefix("youtube:") else { return nil }
    return String(k.dropFirst("youtube:".count))
}

extension OnlineSong {
    /// It only has a name so far, or only a video.
    var waiting: Bool { key == nil && (url.hasPrefix("find:") || ((title ?? "").isEmpty && videoId(url) != nil)) }
    /// YouTube doesn't have it.
    var missing: Bool { key == nil && url.hasPrefix("none:") }

    /// One that wasn't found, to be looked for again.
    var lookedForAgain: OnlineSong {
        guard missing else { return self }
        var s = self
        s.url = (title ?? "").isEmpty ? "https://www.youtube.com/watch?v=\(url.dropFirst("none:".count))" : "find:\(nameOf(title, artist))"
        return s
    }

    fileprivate var nameKey: String? { (title ?? "").isEmpty ? nil : nameOf(title, artist) }

    init(_ i: ImportItem, server: String) {
        let url = i.url ?? "find:\(nameOf(i.title, i.artist))"
        if let id = i.track_id {
            self.init(url: url, key: "\(server)|\(id)")
        } else {
            self.init(url: url, title: i.title.isEmpty ? nil : i.title, artist: i.artist, ms: i.ms)
        }
    }

    /// What a found song (or nothing) makes of the one that was looked for.
    func settled(_ hit: ExternalHit?) -> OnlineSong {
        var s = self
        guard let hit else {
            s.url = "none:\(videoId(url) ?? nameOf(title, artist))"
            return s
        }
        s.url = hit.url
        if (title ?? "").isEmpty { s.title = hit.title }
        s.artist = artist ?? hit.artist
        s.ms = ms ?? hit.duration_ms
        return s
    }
}

// MARK: - The services' own players

/// Where a playlist's own page is, from the player the server gave for it.
func pageOf(_ player: String) -> String {
    guard let u = URLComponents(string: player) else { return player }
    if u.host == "w.soundcloud.com" { return u.queryItems?.first { $0.name == "url" }?.value ?? player }
    return "https://open.spotify.com" + u.path.replacingOccurrences(of: "/embed", with: "")
}

struct OwnPlayer: Equatable {
    var service: String
    var src: String
}

/// The service's own player for a playlist that only plays there, or nil.
func playerOf(_ p: Playlist) -> OwnPlayer? {
    guard let o = p.online, o.songs.isEmpty, let u = URLComponents(string: o.url), u.scheme == "https" else { return nil }
    if u.host == "open.spotify.com", u.path.range(of: "^/(playlist|album)/[A-Za-z0-9]+$", options: .regularExpression) != nil {
        return OwnPlayer(service: ServiceIds.spotify, src: "https://open.spotify.com/embed\(u.path)")
    }
    if u.host == "soundcloud.com" {
        return OwnPlayer(service: ServiceIds.soundcloud, src: "https://w.soundcloud.com/player/?url=\(encodePart(o.url))&show_comments=false")
    }
    return nil
}

// MARK: - Adding what was read

struct Brought {
    var data: ProfileData
    var playlists = 0
    var songs = 0
    /// The playlist to open, when there's just one.
    var open: String?
}

private func unique(_ keys: [String]) -> [String] {
    var seen = Set<String>()
    return keys.filter { seen.insert($0).inserted }
}

/// Puts what was read into the profile. A playlist brought over before gets its
/// new songs instead of a second copy.
func addImport(_ d: ProfileData, _ r: ImportResult, server: String, from: String?, likesName: String, newId: () -> String) -> Brought {
    var out = Brought(data: d)
    var touched: [String] = []
    let lists = (r.likes.isEmpty ? [] : [ImportPlaylist(name: likesName, items: r.likes)]) + r.playlists
    for l in lists where !l.items.isEmpty || l.player != nil {
        let name = l.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let url = l.player.map(pageOf) ?? from ?? "import:\(encodePart(name.lowercased()))"
        let songs = l.items.map { OnlineSong($0, server: server) }
        out.songs += songs.count
        let at = out.data.playlists.firstIndex { p in p.online.map { $0.server == server && listKey($0.url) == listKey(url) } ?? false }
        if let at, let old = out.data.playlists[at].online {
            let known = Set(old.songs.compactMap(\.nameKey))
            let now = moreSongs(old.songs, songs.filter { s in s.nameKey.map { !known.contains($0) } ?? true })
            out.data.playlists[at].online?.songs = now
            out.data.playlists[at].tracks = unique(out.data.playlists[at].tracks + now.dropFirst(old.songs.count).compactMap(\.key))
            touched.append(out.data.playlists[at].id)
        } else {
            let id = newId()
            out.data.playlists.append(Playlist(id: id, name: String((name.isEmpty ? "Imported playlist" : name).prefix(80)),
                                               tracks: unique(songs.compactMap(\.key)), online: OnlineList(url: url, server: server, songs: songs)))
            touched.append(id)
        }
    }
    out.data.likes = unique(r.likes.compactMap { i in i.track_id.map { "\(server)|\($0)" } } + d.likes)
    out.playlists = touched.count
    out.open = touched.count == 1 ? touched[0] : nil
    return out
}

/// Takes an import back out: `before` is the profile as it was.
func undoImport(_ d: ProfileData, before: ProfileData, liked: Bool) -> ProfileData {
    var out = d
    let old = Dictionary(before.playlists.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    out.playlists = d.playlists.compactMap { p in old[p.id].map { $0.online != nil ? $0 : p } }
    if liked {
        let likes = Set(before.likes)
        out.likes = d.likes.filter { likes.contains($0) }
    }
    return out
}

// MARK: - The rows of a playlist

/// One song to show: yours (`at` is its place in the playlist), or one that plays from YouTube (`song`).
struct PlaylistRow {
    var t: Track
    var at: Int?
    var song: OnlineSong?
}

/// Your songs and the ones from YouTube, in the online playlist's order.
func rowsOf(_ p: Playlist, find: (String) -> Track?, asTrack: (OnlineSong, String) -> Track) -> [PlaylistRow] {
    var after: [String: [PlaylistRow]] = [:]
    var last = ""
    let mine = Set(p.tracks)
    for s in p.online?.songs ?? [] {
        if let key = s.key {
            if mine.contains(key), find(key) != nil { last = key }
            continue
        }
        guard !(s.title ?? "").isEmpty, let id = videoId(s.url) else { continue }
        after[last, default: []].append(PlaylistRow(t: asTrack(s, id), song: s))
    }
    var rows = after[""] ?? []
    for (at, k) in p.tracks.enumerated() {
        if let t = find(k) { rows.append(PlaylistRow(t: t, at: at)) }
        // A song that's in it twice brings what follows it once.
        rows += after.removeValue(forKey: k) ?? []
    }
    return rows
}

/// Videos playing one after the other in YouTube's own player.
struct YoutubeList: Identifiable, Equatable {
    let id = UUID()
    var title: String
    var videos: [String]

    var src: String {
        let rest = videos.dropFirst().joined(separator: ",")
        return "https://www.youtube.com/embed/\(videos.first ?? "")?autoplay=1&playsinline=1" + (rest.isEmpty ? "" : "&playlist=\(rest)")
    }
}

private func fromYoutube(_ t: Track) -> Bool { t.external?.source == "YouTube" }

extension AppModel {
    /// A playlist's songs: `mine` are yours, and the rest play from YouTube.
    func rows(_ p: Playlist, mine: [Track]) -> [PlaylistRow] {
        let byKey = Dictionary(mine.map { (trackKey($0), $0) }, uniquingKeysWith: { a, _ in a })
        return rowsOf(p, find: { byKey[$0] }) { s, v in
            ExternalHit(service: ServiceIds.youtube, id: v, title: s.title ?? "", artist: s.artist, duration_ms: s.ms, image: nil, url: s.url, embed: nil).youtubeTrack
        }
    }

    /// Changes songs of a playlist, wherever they are in it by now. Nil takes one out.
    func changeSongs(_ id: String, _ f: (OnlineSong) -> OnlineSong?) {
        update { d in
            var c = d
            guard let i = c.playlists.firstIndex(where: { $0.id == id }), let o = c.playlists[i].online else { return c }
            c.playlists[i].online?.songs = o.songs.compactMap(f)
            return c
        }
    }

    /// Stops finding a playlist's songs for now, or goes on where it stopped.
    func pauseFinding(_ id: String, _ paused: Bool) {
        update { d in
            var c = d
            guard let i = c.playlists.firstIndex(where: { $0.id == id }) else { return c }
            c.playlists[i].online?.paused = paused ? true : nil
            return c
        }
    }

    /// Finds a playlist's songs on YouTube, the first ones first, until they're all found or the task is
    /// cancelled. False when YouTube or the server didn't answer.
    func findSongs(_ id: String) async -> Bool {
        while !Task.isCancelled, let api, settings.usable(ServiceIds.youtube) {
            var seen = Set<String>()
            let waiting = viewData.playlists.first { $0.id == id && $0.online?.paused != true }?.online?.songs.filter { $0.waiting && seen.insert($0.url).inserted } ?? []
            let todo = Array(waiting.prefix(6))
            if todo.isEmpty { return true }
            do {
                let r = try await api.findSongs(todo.map { s in
                    WantedSong(title: s.title ?? "", artist: s.artist, ms: s.ms, url: videoId(s.url) == nil ? nil : s.url)
                })
                if Task.isCancelled { return true }
                logLookups(r.lookups ?? [])
                var got: [String: ExternalHit?] = [:]
                for (i, s) in todo.enumerated() { got.updateValue(i < r.songs.count ? r.songs[i] : nil, forKey: s.url) }
                changeSongs(id) { s in
                    guard s.waiting, let hit = got[s.url] else { return s }
                    return s.settled(hit)
                }
            } catch {
                return Task.isCancelled
            }
        }
        return true
    }

    /// Plays a list, wherever its songs come from; nil shuffles it. While the YouTube downloader is off,
    /// songs from YouTube play in YouTube's own player.
    func playList(_ list: [Track], at: Int?, with player: Player) {
        guard !list.isEmpty else { return }
        guard ytReady == false, list.contains(where: fromYoutube) else {
            if let at { player.play(list, start: at) } else { player.shufflePlay(list) }
            if fromYoutube(list[at ?? 0]) { showToast("Getting it from YouTube. This takes a few seconds.") }
            return
        }
        let order = at == nil ? list.shuffled() : list
        let first = at ?? 0
        // Your own song plays here, with the rest of your own.
        if !fromYoutube(order[first]) {
            player.play(order.filter { !fromYoutube($0) }, start: order[..<first].filter { !fromYoutube($0) }.count)
            return
        }
        let videos = order[first...].filter(fromYoutube).compactMap { videoId($0.external?.page) }
        guard !videos.isEmpty else { return }
        if player.playing { player.toggle() }
        youtube = YoutubeList(title: order[first].displayTitle, videos: Array(videos.prefix(100)))
    }
}
