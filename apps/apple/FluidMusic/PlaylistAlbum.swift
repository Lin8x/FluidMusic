import Foundation

// Turning a playlist into an album. The server writes the album into the
// songs' own tags, so it's an album everywhere, and remembers the online
// playlist it came from: songs you save from that playlist later join the same
// album. The same rules as the desktop app's playlistAlbum.ts.

/// An album made from a playlist.
struct PlaylistAlbum: Codable, Equatable {
    /// What undoes it.
    var id: String
    /// Nil while none of its songs are here.
    var album_id: Int64?
    var title: String
}

struct PlaylistAlbumMade: Codable {
    var album: PlaylistAlbum
    var count: Int
}

/// What the server needs to make the album.
struct PlaylistToAlbum: Codable, Equatable {
    struct Page: Codable, Equatable {
        var url: String
        var track: Int64?
    }

    var title: String
    var artist: String
    /// The songs, in order.
    var tracks: [Int64]
    /// The online playlist it was downloaded from, and its songs.
    var url: String?
    var pages: [Page] = []
}

/// Who the album is by: the artist every song has, or "Various Artists".
func albumArtist(_ list: [Track]) -> String {
    list.first?.artistNames.first { n in list.allSatisfy { $0.artistNames.contains(n) } } ?? "Various Artists"
}

/// `list` holds the playlist's songs in the library, and `server` is AppModel.serverKey.
func albumRequest(_ p: Playlist, _ list: [Track], title: String, artist: String, server: String) -> PlaylistToAlbum {
    var body = PlaylistToAlbum(title: title.trimmingCharacters(in: .whitespaces), artist: artist.trimmingCharacters(in: .whitespaces), tracks: list.map(\.id))
    guard let online = p.online, online.server == server else { return body }
    body.url = online.url
    body.pages = online.songs.map { s in
        PlaylistToAlbum.Page(url: s.url, track: s.key.flatMap { k in k.split(separator: "|").last.flatMap { Int64($0) } })
    }
    return body
}

extension AppModel {
    /// Makes the playlist an album, in place of the playlist, and opens it.
    func convertToAlbum(_ p: Playlist, _ list: [Track], title: String, artist: String) async throws {
        guard let api else { throw ApiError(status: 0, message: "Can't reach the server") }
        let made: PlaylistAlbumMade
        do {
            made = try await api.playlistToAlbum(albumRequest(p, list, title: title, artist: artist, server: serverKey))
        } catch let e as ApiError where e.status == 404 || e.status == 405 {
            throw ApiError(status: e.status, message: "Your server needs an update before it can turn playlists into albums.")
        }
        let putBack = takeOutPlaylist(p.id)
        await refreshLibrary(quiet: true).value
        if let id = made.album.album_id { goTo = GoTo(.dest(.album(id))) }
        showToast("“\(made.album.title)” is now an album with \(songCount(made.count))") {
            Task {
                do {
                    try await api.undoPlaylistAlbum(made.album.id)
                    putBack()
                    await self.refreshLibrary(quiet: true).value
                    self.goTo = GoTo(.dest(.playlist(p.id)))
                    self.showToast("\(p.name) is a playlist again")
                } catch {
                    self.showToast(error.localizedDescription)
                }
            }
        }
    }
}
