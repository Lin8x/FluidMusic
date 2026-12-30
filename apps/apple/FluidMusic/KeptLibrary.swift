import Foundation

/// The library as it was last seen, so the app opens with your music at once
/// and refreshes it when the server answers. The same as the Android app
/// (KeptLibrary.kt). It holds no token.
struct KeptLibrary: Codable, Sendable {
    /// The address it came from, or `thisDevice` (its own library has a new address each run).
    var server: String
    var health: Health
    var me: Me
    var albums: [Album]
    var artists: [Artist]
    var tracks: [Track]

    static let thisDevice = "this-device"

    /// What a server's kept library is filed under.
    static func key(_ c: ServerConn) -> String { c.local == true ? thisDevice : c.filed }

    /// The library kept for `server`, or nil when there is none or it can't be read.
    static func read(_ url: URL, server: String) -> KeptLibrary? {
        guard let d = try? Data(contentsOf: url), let k = try? JSONDecoder().decode(KeptLibrary.self, from: d), k.server == server else { return nil }
        return k
    }

    func write(_ url: URL) throws {
        try JSONEncoder().encode(self).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}

/// An album's page from the library already here, or nil when it isn't in it.
func albumIn(_ id: Int64, albums: [Album], tracks: [Track]) -> AlbumDetail? {
    guard let a = albums.first(where: { $0.id == id }) else { return nil }
    let songs = tracks.filter { $0.album_id == id }.sorted {
        ($0.disc_no ?? 1, $0.track_no ?? 0, $0.id) < ($1.disc_no ?? 1, $1.track_no ?? 0, $1.id)
    }
    return songs.isEmpty ? nil : AlbumDetail(album: a, tracks: songs)
}

/// An artist's page from the library already here, or nil when they aren't in it.
func artistIn(_ id: Int64, artists: [Artist], albums: [Album], tracks: [Track]) -> ArtistDetail? {
    guard let a = artists.first(where: { $0.id == id }) else { return nil }
    let songs = tracks.filter { $0.isByArtist(id) }
    let theirs = albums.filter { $0.album_artist_id == id }.sorted { ($0.year ?? 0) < ($1.year ?? 0) }
    return songs.isEmpty && theirs.isEmpty ? nil : ArtistDetail(artist: a, albums: theirs, tracks: songs)
}

/// Seconds to wait before trying the server again on its own: 3, then longer, up to a minute.
func retryWait(_ tries: Int) -> Double { min(60, 3 * pow(2, Double(min(max(tries, 0), 5)))) }
