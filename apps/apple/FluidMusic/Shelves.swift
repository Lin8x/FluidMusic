import Foundation

// What Home and Your Library show (the same rules as the web app's shelves.ts
// and Android's Shelves.kt). Home grows with the library: nothing, one song, a
// few songs or a big collection each get their own layout.

enum LibSize { case empty, one, few, many }

/// Up to this many songs, Home lists every song instead of shelves.
let fewSongs = 12

func libSize(_ songs: Int) -> LibSize {
    if songs <= 0 { return .empty }
    if songs == 1 { return .one }
    return songs < fewSongs ? .few : .many
}

enum ItemKind: Int { case liked, playlist, album, artist, song }

/// One thing in Your Library or a Home tile.
struct LibItem: Identifiable, Equatable {
    let kind: ItemKind
    /// Unique across kinds, e.g. `album:12`.
    let id: String
    /// Album, artist or song id (as text), or the playlist id.
    let ref: String
    let title: String
    let sub: String
    let creator: String
    let coverTrack: Int64?
    /// Larger is newer: the newest song id in it.
    let added: Int64
    /// How often songs in it were played.
    let played: Int
    let count: Int
    /// The artists in `sub`, each opening their own page.
    var by: [NamePart] = []

    var dest: Dest? {
        switch kind {
        case .liked: .liked
        case .playlist: .playlist(ref)
        case .album: Int64(ref).map { .album($0) }
        case .artist: Int64(ref).map { .artist($0) }
        case .song: nil
        }
    }
}

private func songsText(_ n: Int) -> String { "\(n) \(n == 1 ? "song" : "songs")" }

func libraryItems(albums: [Album], artists: [Artist], tracks: [Track], playlists: [Playlist], liked: [Track],
                  resolve: ([String]) -> [Track], plays: (Track) -> Int, showLiked: Bool = true) -> [LibItem] {
    var out: [LibItem] = []
    func sum(_ ts: [Track]) -> Int { ts.reduce(0) { $0 + plays($1) } }
    if showLiked || !liked.isEmpty {
        out.append(LibItem(kind: .liked, id: "liked", ref: "liked", title: "Liked songs", sub: "Playlist · \(songsText(liked.count))", creator: "",
                           coverTrack: nil, added: Int64.max, played: sum(liked), count: liked.count))
    }
    for (n, p) in playlists.enumerated() {
        let ts = resolve(p.tracks)
        // Songs that play from YouTube count too; one from Spotify or SoundCloud plays in their own player.
        let count = ts.count + (p.online?.songs.filter { $0.key == nil && !$0.missing }.count ?? 0)
        let note = playerOf(p).flatMap { externalNames[$0.service] } ?? songsText(count)
        out.append(LibItem(kind: .playlist, id: "playlist:\(p.id)", ref: p.id, title: p.name, sub: "Playlist · \(note)", creator: "",
                           coverTrack: ts.first?.id, added: 1_000_000_000_000 + Int64(n), played: sum(ts), count: count))
    }
    // An album shows once you have at least two of its songs; one song of an album is listed as that song.
    let byAlbum = Dictionary(grouping: tracks.filter { $0.album_id != nil }, by: { $0.album_id! })
    let known = Set(artists.map { $0.name.lowercased() })
    func isAlbum(_ id: Int64?) -> Bool { id.map { (byAlbum[$0]?.count ?? 0) >= 2 } ?? false }
    for a in albums where isAlbum(a.id) {
        let ts = byAlbum[a.id] ?? []
        out.append(LibItem(kind: .album, id: "album:\(a.id)", ref: String(a.id), title: a.title, sub: "Album · \(a.album_artist ?? "Unknown artist")",
                           creator: a.album_artist ?? "", coverTrack: a.cover_track_id, added: ts.map(\.id).max() ?? a.cover_track_id ?? 0,
                           played: sum(ts), count: a.track_count, by: a.nameParts(known: known)))
    }
    var byArtist: [Int64: [Track]] = [:]
    for t in tracks { for a in t.allArtists { byArtist[a.id, default: []].append(t) } }
    for a in artists {
        let ts = byArtist[a.id] ?? []
        let cover = albums.first { $0.album_artist_id == a.id && $0.cover_track_id != nil }?.cover_track_id ?? ts.first?.id
        out.append(LibItem(kind: .artist, id: "artist:\(a.id)", ref: String(a.id), title: a.name, sub: "Artist", creator: a.name,
                           coverTrack: cover, added: ts.map(\.id).max() ?? 0, played: sum(ts), count: a.track_count))
    }
    for t in tracks where !isAlbum(t.album_id) { out.append(songItem(t, played: plays(t), known: known)) }
    return out
}

func songItem(_ t: Track, played: Int = 0, known: Set<String> = []) -> LibItem {
    let artist = t.artist ?? t.album_artist ?? "Unknown artist"
    return LibItem(kind: .song, id: "song:\(t.id)", ref: String(t.id), title: t.title ?? "Unknown song", sub: "Song · \(artist)", creator: artist,
                   coverTrack: t.id, added: t.id, played: played, count: 1, by: t.nameParts(known: known))
}

enum LibFilter: String, CaseIterable { case all = "All", playlists = "Playlists", albums = "Albums", artists = "Artists", songs = "Songs" }

enum LibSort: String, CaseIterable { case played = "Most played", added = "Recently added", alpha = "Alphabetical", creator = "Creator" }

enum LibView: String, CaseIterable { case list = "List", compact = "Compact", grid = "Grid" }

private func kinds(_ f: LibFilter) -> Set<ItemKind> {
    switch f {
    case .all, .songs: [.liked, .playlist, .album, .artist, .song]
    case .playlists: [.liked, .playlist]
    case .albums: [.album]
    case .artists: [.artist]
    }
}

/// Only the chips the library has, so a small library isn't a row of empty filters.
func availableFilters(_ items: [LibItem], songCount: Int) -> [LibFilter] {
    var out: [LibFilter] = []
    if items.contains(where: { $0.kind == .liked || $0.kind == .playlist }) { out.append(.playlists) }
    if items.contains(where: { $0.kind == .album }) { out.append(.albums) }
    if items.contains(where: { $0.kind == .artist }) { out.append(.artists) }
    if songCount > 0 { out.append(.songs) }
    return out
}

func fold(_ s: String) -> String { s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil) }

func filterItems(_ items: [LibItem], _ f: LibFilter, query: String = "") -> [LibItem] {
    let q = fold(query.trimmingCharacters(in: .whitespaces))
    let k = kinds(f)
    return items.filter { k.contains($0.kind) && (q.isEmpty || fold($0.title).contains(q) || fold($0.creator).contains(q)) }
}

/// On a tie, the album or song itself comes before a playlist that holds it.
private func direct(_ x: LibItem) -> Int { x.kind == .album || x.kind == .song ? 0 : 1 }

private func alphaLess(_ a: LibItem, _ b: LibItem) -> Bool { a.title.localizedCaseInsensitiveCompare(b.title) == .orderedAscending }

/// Liked songs stays pinned on top.
func sortItems(_ items: [LibItem], _ sort: LibSort) -> [LibItem] {
    let rest = items.filter { $0.kind != .liked }.sorted { a, b in
        switch sort {
        case .played:
            if a.played != b.played { return a.played > b.played }
            if direct(a) != direct(b) { return direct(a) < direct(b) }
            if a.added != b.added { return a.added > b.added }
            return alphaLess(a, b)
        case .added:
            return a.added != b.added ? a.added > b.added : alphaLess(a, b)
        case .alpha:
            return alphaLess(a, b)
        case .creator:
            let x = a.creator.isEmpty ? "\u{FFFF}" : a.creator.lowercased(), y = b.creator.isEmpty ? "\u{FFFF}" : b.creator.lowercased()
            return x != y ? x < y : alphaLess(a, b)
        }
    }
    return items.filter { $0.kind == .liked } + rest
}

func sortSongs(_ tracks: [Track], _ sort: LibSort, plays: (Track) -> Int, query: String = "") -> [Track] {
    let q = fold(query.trimmingCharacters(in: .whitespaces))
    let list = q.isEmpty ? tracks : tracks.filter { t in [t.title, t.artist ?? t.album_artist, t.album].contains { $0.map { fold($0).contains(q) } ?? false } }
    let title = { (t: Track) in (t.title ?? "").lowercased() }
    let artist = { (t: Track) in (t.artist ?? t.album_artist ?? "\u{FFFF}").lowercased() }
    switch sort {
    case .played: return list.sorted { plays($0) != plays($1) ? plays($0) > plays($1) : $0.id > $1.id }
    case .added: return list.sorted { $0.id > $1.id }
    case .alpha: return list.sorted { title($0) < title($1) }
    case .creator: return list.sorted { artist($0) != artist($1) ? artist($0) < artist($1) : title($0) < title($1) }
    }
}

/// Home's tiles: most played first, then Liked songs, then the newest.
func homeTiles(_ items: [LibItem], max: Int = 8) -> [LibItem] {
    Array(items.filter { $0.kind != .artist && !($0.kind == .liked && $0.count == 0) }.sorted { a, b in
        if a.played != b.played { return a.played > b.played }
        let da = a.played > 0 ? direct(a) : 0, db = b.played > 0 ? direct(b) : 0
        if da != db { return da < db }
        let la = a.kind == .liked ? 0 : 1, lb = b.kind == .liked ? 0 : 1
        if la != lb { return la < lb }
        return a.added > b.added
    }.prefix(max))
}

/// Artists you play most, then the ones with the most songs.
func topArtists(_ items: [LibItem], max: Int = 12) -> [LibItem] {
    Array(items.filter { $0.kind == .artist }.sorted { a, b in
        if a.played != b.played { return a.played > b.played }
        if a.count != b.count { return a.count > b.count }
        return alphaLess(a, b)
    }.prefix(max))
}

extension AppModel {
    func plays(_ t: Track) -> Int { viewData.plays?[trackKey(t)] ?? 0 }

    /// Everything in Your Library, as tiles and rows.
    var libraryItemsNow: [LibItem] {
        libraryItems(albums: visibleAlbums, artists: visibleArtists, tracks: visibleTracks, playlists: inDecoy ? [] : viewData.playlists,
                     liked: resolve(viewData.likes), resolve: { resolve($0) }, plays: { plays($0) }, showLiked: !inDecoy)
    }
}
