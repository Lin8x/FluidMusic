import Foundation

// Server models use the server's JSON names (snake_case) as property names, so
// no key-conversion strategy is involved.

struct Track: Codable, Identifiable, Hashable {
    let id: Int64
    var album_id: Int64?
    var artist_id: Int64?
    var title: String?
    var artist: String?
    var album: String?
    var album_artist: String?
    var track_no: Int?
    var disc_no: Int?
    var year: Int?
    var genre: String?
    var duration_ms: Int64
    var codec: String
    var sample_rate: Int?
    var bit_depth: Int?
    var bitrate: Int?
    /// Set for songs suggested by discovery (not in your library).
    var external: ExternalSong?

    var displayTitle: String { title ?? "Unknown song" }
    var displayArtist: String { artist ?? album_artist ?? "Unknown artist" }
}

struct ExternalSong: Codable, Hashable {
    var id: String
    var source: String
    var license: String
    var page: String?
    var because: String
    var has_cover: Bool
}

struct Suggestion: Codable, Identifiable {
    var id: String
    var title: String
    var artist: String
    var source: String
    var license: String
    var duration_ms: Int64
    var page: String?
    var genres: [String]
    var because: String
    var has_cover: Bool

    /// A playable track with a stable negative id.
    var track: Track {
        var h: Int64 = 0
        for u in id.unicodeScalars { h = (h &* 31 &+ Int64(u.value)) & 0x7fffffff }
        return Track(id: -(h + 1), album_id: nil, artist_id: nil, title: title, artist: artist, album: nil, album_artist: nil,
                     track_no: nil, disc_no: nil, year: nil, genre: genres.first, duration_ms: duration_ms, codec: "MP3",
                     sample_rate: nil, bit_depth: nil, bitrate: nil,
                     external: ExternalSong(id: id, source: source, license: license, page: page, because: because, has_cover: has_cover))
    }
}

struct Lookup: Codable { var at: Int64; var to: String; var what: String }
struct DiscoveryResult: Codable { var suggestions: [Suggestion]; var lookups: [Lookup] }

struct PlayerState: Codable, Equatable {
    var track_id: Int64?
    var title: String?
    var artist: String?
    var position_ms: Int64 = 0
    var duration_ms: Int64 = 0
    var playing = false
    var volume: Double = 1
}

struct RemotePlayer: Codable, Identifiable {
    var id: String
    var name: String
    var kind: String
    var state: PlayerState
}

struct LogEntry: Codable, Equatable { var at: Double; var to: String; var what: String }

struct Album: Codable, Identifiable, Hashable {
    let id: Int64
    var title: String
    var album_artist: String?
    var album_artist_id: Int64?
    var year: Int?
    var track_count: Int
    var duration_ms: Int64
    var cover_track_id: Int64?
}

struct Artist: Codable, Identifiable, Hashable {
    let id: Int64
    var name: String
    var album_count: Int
    var track_count: Int
}

struct AlbumDetail: Codable { var album: Album; var tracks: [Track] }
struct ArtistDetail: Codable { var artist: Artist; var albums: [Album]; var tracks: [Track] }

struct SearchResults: Codable {
    var tracks: [Track] = []
    var albums: [Album] = []
    var artists: [Artist] = []
}

struct Health: Codable {
    var ok: Bool
    var id: String?
    var name: String
    var version: String
    var onion_address: String?
    var transcoding: Bool
}

struct Me: Codable { var id: Int64; var name: String; var role: String }

struct ServerConn: Codable, Equatable {
    var url: String
    var token: String
    var name: String?
}

// MARK: - Profile data (the same JSON as the desktop and Android apps)

private extension KeyedDecodingContainer {
    func value<T: Decodable>(_ key: Key, _ fallback: T) -> T {
        ((try? decodeIfPresent(T.self, forKey: key)) ?? nil) ?? fallback
    }
}

struct Settings: Codable, Equatable {
    var theme = "fluid"
    var themeCustom: [String: String] = [:]
    var appear = "Dark"
    var streamQ = "Original"
    var volume = 0.8
    var normalize = true
    var visual = "Waves"
    var calm = false
    /// Suggest songs you don't have yet (sends only genre and artist names).
    var discover = true

    init() {}

    enum CodingKeys: String, CodingKey { case theme, themeCustom, appear, streamQ, volume, normalize, visual, calm, discover }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Settings()
        theme = c.value(.theme, d.theme)
        themeCustom = c.value(.themeCustom, d.themeCustom)
        appear = c.value(.appear, d.appear)
        streamQ = c.value(.streamQ, d.streamQ)
        volume = c.value(.volume, d.volume)
        normalize = c.value(.normalize, d.normalize)
        visual = c.value(.visual, d.visual)
        calm = c.value(.calm, d.calm)
        discover = c.value(.discover, d.discover)
    }
}

struct Playlist: Codable, Equatable, Identifiable {
    var id: String
    var name: String
    var tracks: [String] = []
}

struct Clock: Codable, Equatable {
    var likes: [String: Double] = [:]
    var playlists: [String: Double] = [:]
    var settings: Double = 0

    init() {}
    init(likes: [String: Double], playlists: [String: Double], settings: Double) {
        self.likes = likes
        self.playlists = playlists
        self.settings = settings
    }

    enum CodingKeys: String, CodingKey { case likes, playlists, settings }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        likes = c.value(.likes, [:])
        playlists = c.value(.playlists, [:])
        settings = c.value(.settings, 0)
    }
}

struct SyncInfo: Codable, Equatable {
    var id: String
    var key: String
    var epoch: Int
    var device: String
    var deviceKeys: String
    var version: Int64
    var lastSynced: Double?
    var lastError: String?
}

struct BackupConf: Codable, Equatable {
    var ns: String
    var password: String?
    var schedule = "Daily"
    var keep = 7
    var lastBackup: Double?
    var lastError: String?
}

struct ProfileData: Codable, Equatable {
    var v = 1
    var settings = Settings()
    var likes: [String] = []
    var playlists: [Playlist] = []
    /// Decoy mode only: album ids it shows, per server id.
    var show: [String: [Int64]]?
    var clock: Clock?
    var profileT: Double?
    var sync: SyncInfo?
    var backups: BackupConf?
    /// How often each song was played (track key → count).
    var plays: [String: Int]?
    /// Every request that left this device or your server for this profile.
    var log: [LogEntry]?

    init() {}

    enum CodingKeys: String, CodingKey { case v, settings, likes, playlists, show, clock, profileT, sync, backups, plays, log }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        v = c.value(.v, 1)
        settings = c.value(.settings, Settings())
        likes = c.value(.likes, [])
        playlists = c.value(.playlists, [])
        show = (try? c.decodeIfPresent([String: [Int64]].self, forKey: .show)) ?? nil
        clock = (try? c.decodeIfPresent(Clock.self, forKey: .clock)) ?? nil
        profileT = (try? c.decodeIfPresent(Double.self, forKey: .profileT)) ?? nil
        sync = (try? c.decodeIfPresent(SyncInfo.self, forKey: .sync)) ?? nil
        backups = (try? c.decodeIfPresent(BackupConf.self, forKey: .backups)) ?? nil
        plays = (try? c.decodeIfPresent([String: Int].self, forKey: .plays)) ?? nil
        log = (try? c.decodeIfPresent([LogEntry].self, forKey: .log)) ?? nil
    }
}

/// The public part of a stored profile record (the rest is encrypted).
struct ProfileRecord: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var color: String
    var photo: String?
    var created_at: Int64?
    var lock: String?
    var failures: Int?
    var locked_until: Int64?
}

enum JSON {
    static func encode<T: Encodable>(_ v: T) -> String {
        (try? String(data: JSONEncoder().encode(v), encoding: .utf8)) ?? "{}"
    }

    static func decode<T: Decodable>(_ t: T.Type, _ s: String) -> T? {
        try? JSONDecoder().decode(t, from: Data(s.utf8))
    }
}

func formatTime(_ seconds: Int64) -> String {
    let s = max(0, seconds)
    let h = s / 3600, m = (s % 3600) / 60, ss = s % 60
    return h > 0 ? String(format: "%d:%02d:%02d", h, m, ss) : String(format: "%d:%02d", m, ss)
}

/// "FLAC 24/96", "MP3 320", like the mockup.
func formatFormat(_ t: Track) -> String {
    if ["FLAC", "ALAC", "PCM"].contains(t.codec), let bd = t.bit_depth, let sr = t.sample_rate {
        return "\(t.codec == "PCM" ? "WAV" : t.codec) \(bd)/\(sr / 1000)"
    }
    if let br = t.bitrate { return "\(t.codec) \(br)" }
    return t.codec
}

func greeting(_ hour: Int) -> String {
    switch hour {
    case ..<5: return "Good evening"
    case ..<12: return "Good morning"
    case ..<18: return "Good afternoon"
    default: return "Good evening"
    }
}
