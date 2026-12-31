import Foundation

// Server models use the server's JSON names (snake_case) as property names, so
// no key-conversion strategy is involved.

/// One of a song's artists.
struct ArtistRef: Codable, Identifiable, Hashable {
    let id: Int64
    var name: String
}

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
    /// ReplayGain in hundredths of a dB, or nil when the file has none.
    var gain_track: Double?
    var gain_album: Double?
    /// The page the song came from (a YouTube video, a SoundCloud track…), or nil for files that were added.
    var source: String?
    /// Set for a live radio station played through your server.
    var radio: RadioRef?
    /// Set for a podcast episode played through your server.
    var podcast: EpisodeRef?
    /// Everyone the song is by (`artist_id` is the first). Missing from older servers.
    var artists: [ArtistRef]?

    /// The artists whose pages this song is on.
    var allArtists: [ArtistRef] {
        if let artists, !artists.isEmpty { return artists }
        return artist_id.map { [ArtistRef(id: $0, name: artist ?? "Unknown artist")] } ?? []
    }
    /// The names of everyone the song is by (the album's artist when it has none).
    var artistNames: [String] {
        if let artists, !artists.isEmpty { return artists.map(\.name) }
        return (artist ?? album_artist).map { [$0] } ?? []
    }
    func isByArtist(_ id: Int64) -> Bool { allArtists.contains { $0.id == id } }

    var displayTitle: String { title ?? "Unknown song" }
    var displayArtist: String { artist ?? album_artist ?? "Unknown artist" }
    /// A song from your own library (not a suggestion, a station or an episode).
    var isLibrary: Bool { external == nil && radio == nil && podcast == nil }
}

/// What the player needs to play a radio station.
struct RadioRef: Codable, Hashable {
    /// Server id for /api/radio/stream/{id} (expires after a day).
    var id: String
    var uuid: String
    var image: String?
    var homepage: String?
    var country: String?
    var codec: String?
    var bitrate: Int?
    var tags: [String]
}

/// What the player needs to play a podcast episode.
struct EpisodeRef: Codable, Hashable {
    /// Server id for /api/podcasts/stream/{id}.
    var id: String
    var feed: String
    var guid: String
    var show: String
    var image: String?
    /// Publication date as the feed gives it (usually RFC 2822).
    var published: String?
}

/// A stable negative id for things that aren't library songs (same as the web app).
func negId(_ key: String) -> Int64 {
    var h: Int32 = 0
    for u in key.utf16 { h = h &* 31 &+ Int32(u) }
    let v = Int64(h == 0 ? 1 : h)
    return -abs(v)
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
    /// Goes up every time the player reports (missing on older servers).
    var rev: Int64?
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
    /// Made from a playlist, so its songs have covers of their own. Missing from older servers.
    var song_covers: Bool? = nil
}

struct Artist: Codable, Identifiable, Hashable {
    let id: Int64
    var name: String
    var album_count: Int
    var track_count: Int
}

struct AlbumDetail: Codable { var album: Album; var tracks: [Track] }
struct ArtistDetail: Codable {
    var artist: Artist
    var albums: [Album]
    var tracks: [Track]

    /// Songs with other artists too: deleting them takes them off those artists' pages as well.
    var shared: [Track] { tracks.filter { t in t.allArtists.contains { $0.id != artist.id } } }

    /// Songs by others on this artist's albums. They stay when the artist is deleted, and so does the artist.
    var songsByOthers: Int {
        let mine = Set(albums.map(\.id))
        let onAlbums = tracks.filter { t in t.album_id.map(mine.contains) ?? false }.count
        return max(0, albums.reduce(0) { $0 + $1.track_count } - onAlbums)
    }
}

/// The answer to deleting many songs at once.
struct DeletedSongs: Codable {
    /// A song that couldn't be deleted with the others, and why.
    struct Failed: Codable { let id: Int64; let error: String }
    var deleted: [Int64]
    var failed: [Failed]
    /// What puts them back; older servers have none.
    var undo: [String]?
}

/// What puts one deleted song back.
struct UndoDelete: Codable { var undo: [String]? }

/// A deleted song that can still be put back. `name` is the deleted file's name, and the times are Unix seconds.
struct DeletedSong: Codable, Identifiable, Equatable {
    /// Songs deleted together, such as everything by an artist.
    struct Batch: Codable, Equatable { var id: String; var name: String }
    var id: String
    var name: String
    var title: String?
    var artist: String?
    var expires_at: Int64
    var batch: Batch?
    /// Set when an Android phone keeps the file in its own bin. Only that phone can put it back.
    var system_path: String?

    func daysLeft(now: Int64 = Int64(Date().timeIntervalSince1970)) -> Int { max(1, Int((expires_at - now + 86_399) / 86_400)) }
}

struct DeletedSongList: Codable { var deleted: [DeletedSong] }

/// Deleted songs under one name when they were deleted together.
struct DeletedGroup: Identifiable {
    var id: String
    var name: String?
    var songs: [DeletedSong]

    static func of(_ list: [DeletedSong]) -> [DeletedGroup] {
        var out: [DeletedGroup] = []
        for d in list {
            let id = d.batch?.id ?? d.id
            if let i = out.firstIndex(where: { $0.id == id }) { out[i].songs.append(d) } else { out.append(DeletedGroup(id: id, name: d.batch?.name, songs: [d])) }
        }
        return out.map { g in g.songs.count > 1 ? g : DeletedGroup(id: g.id, name: nil, songs: g.songs) }
    }
}

/// The answer to putting deleted songs back, or removing them for good.
struct RestoredSongs: Codable {
    struct Failed: Codable { let id: String; let error: String }
    var restored: [String]?
    var failed: [Failed]
}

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

/// A file kept out of the library. It's still on disk.
struct HiddenFile: Codable, Identifiable, Equatable {
    var path: String
    var name: String
    var title: String?
    var artist: String?
    var id: String { path }
}

struct HidFile: Codable { var hidden: HiddenFile }

struct HiddenFiles: Codable { var hidden: [HiddenFile] }

/// A deleted song kept from coming back. `name` is the deleted file's name.
struct BlockedSong: Codable, Identifiable, Equatable {
    var id: Int64
    var name: String
    var title: String?
    var artist: String?
}

struct BlockedSongs: Codable { var blocked: [BlockedSong] }

struct Me: Codable { var id: Int64; var name: String; var role: String }

struct ServerConn: Codable, Equatable {
    var url: String
    var token: String
    var name: String?
    /// This device's own library, started inside the app (its address changes each run).
    var local: Bool? = nil
    /// Linked with this device's own key: `url` is on this device and leads to the server through the encrypted channel.
    var linked: Bool? = nil
    /// What downloads and the kept library are filed under, when `url` changes each run.
    var key: String? = nil
    /// For sync: another device on the network, reached through the encrypted channel (see Nearby.swift).
    var nearby: Bool? = nil
    /// For sync: the library in this app, which other devices sync through.
    var own: Bool? = nil

    var filed: String { key ?? url }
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
    /// Start the next song the moment this one ends, with no silence between.
    var gapless = true
    /// Seconds to blend one song into the next (0 = off): 0, 3, 6 or 12.
    var crossfade = 0
    /// Playback speed for podcast episodes only: 1, 1.25, 1.5 or 2.
    var podcastSpeed = 1.0
    /// Look for lyrics on LRCLIB (through your server) when a song has none.
    var lyricsOnline = true
    /// Settings › Services: your choices per service (see Services.swift).
    var services: [String: ServicePrefs] = [:]
    /// Deleting a song keeps it from coming back, unless you say otherwise that time.
    var blockDeleted = false
    /// When the queue runs out, keep playing similar songs.
    var autoplay = true
    /// When the queue runs out, also download a song by the same or a similar artist and play it next.
    var nextDownload = true
    /// When the queue runs out and nothing else is left, start it over.
    var nextLoop = true
    /// Back starts the song over when it's more than 3 s in, instead of going to the previous one.
    var backRestarts = false
    /// The text about risks shown before the first import, once accepted (see Bring.swift).
    var importAccepted: RisksAccepted?

    init() {}

    enum CodingKeys: String, CodingKey {
        case theme, themeCustom, appear, streamQ, volume, normalize, visual, calm, discover, gapless, crossfade, podcastSpeed, lyricsOnline, services
        case autoplay, nextDownload, nextLoop, backRestarts, blockDeleted, importAccepted
    }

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
        gapless = c.value(.gapless, d.gapless)
        // Written as a JSON number by every app; read it as a Double to be lenient.
        crossfade = Int(c.value(.crossfade, Double(d.crossfade)))
        podcastSpeed = c.value(.podcastSpeed, d.podcastSpeed)
        lyricsOnline = c.value(.lyricsOnline, d.lyricsOnline)
        services = c.value(.services, d.services)
        blockDeleted = c.value(.blockDeleted, d.blockDeleted)
        autoplay = c.value(.autoplay, d.autoplay)
        nextDownload = c.value(.nextDownload, d.nextDownload)
        nextLoop = c.value(.nextLoop, d.nextLoop)
        backRestarts = c.value(.backRestarts, d.backRestarts)
        importAccepted = try? c.decodeIfPresent(RisksAccepted.self, forKey: .importAccepted)
    }
}

struct Playlist: Codable, Equatable, Identifiable {
    var id: String
    var name: String
    var tracks: [String] = []
    /// The online playlist it was downloaded from (see PlaylistDownload.swift).
    var online: OnlineList?
}

struct Clock: Codable, Equatable {
    var likes: [String: Double] = [:]
    var playlists: [String: Double] = [:]
    var settings: Double = 0
    /// Favourite stations by uuid (missing in data from older versions).
    var stations: [String: Double] = [:]
    /// Followed podcasts by feed URL (missing in data from older versions).
    var podcasts: [String: Double] = [:]

    init() {}
    init(likes: [String: Double], playlists: [String: Double], settings: Double,
         stations: [String: Double] = [:], podcasts: [String: Double] = [:]) {
        self.likes = likes
        self.playlists = playlists
        self.settings = settings
        self.stations = stations
        self.podcasts = podcasts
    }

    enum CodingKeys: String, CodingKey { case likes, playlists, settings, stations, podcasts }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        likes = c.value(.likes, [:])
        playlists = c.value(.playlists, [:])
        settings = c.value(.settings, 0)
        stations = c.value(.stations, [:])
        podcasts = c.value(.podcasts, [:])
    }
}

/// A favourite radio station (synced; same JSON as the other apps).
struct SavedStation: Codable, Equatable, Identifiable {
    var uuid: String
    var name: String
    var tags: [String] = []
    var country: String?
    var codec: String?
    var bitrate: Int?
    var homepage: String?
    var added_at: Double
    var id: String { uuid }

    enum CodingKeys: String, CodingKey { case uuid, name, tags, country, codec, bitrate, homepage, added_at }

    init(uuid: String, name: String, tags: [String] = [], country: String? = nil, codec: String? = nil, bitrate: Int? = nil,
         homepage: String? = nil, added_at: Double) {
        self.uuid = uuid
        self.name = name
        self.tags = tags
        self.country = country
        self.codec = codec
        self.bitrate = bitrate
        self.homepage = homepage
        self.added_at = added_at
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        uuid = try c.decode(String.self, forKey: .uuid)
        name = c.value(.name, "")
        tags = c.value(.tags, [])
        country = (try? c.decodeIfPresent(String.self, forKey: .country)) ?? nil
        codec = (try? c.decodeIfPresent(String.self, forKey: .codec)) ?? nil
        bitrate = (try? c.decodeIfPresent(Int.self, forKey: .bitrate)) ?? nil
        homepage = (try? c.decodeIfPresent(String.self, forKey: .homepage)) ?? nil
        added_at = c.value(.added_at, 0)
    }

    // Always write every key (null included), like the web app.
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(uuid, forKey: .uuid)
        try c.encode(name, forKey: .name)
        try c.encode(tags, forKey: .tags)
        try c.encode(country, forKey: .country)
        try c.encode(codec, forKey: .codec)
        try c.encode(bitrate, forKey: .bitrate)
        try c.encode(homepage, forKey: .homepage)
        try c.encode(added_at, forKey: .added_at)
    }
}

/// A podcast you follow (synced), keyed by its RSS feed URL.
struct PodcastSub: Codable, Equatable, Identifiable {
    var feed: String
    var title: String
    var author: String?
    var added_at: Double
    var id: String { feed }

    enum CodingKeys: String, CodingKey { case feed, title, author, added_at }

    init(feed: String, title: String, author: String? = nil, added_at: Double) {
        self.feed = feed
        self.title = title
        self.author = author
        self.added_at = added_at
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        feed = try c.decode(String.self, forKey: .feed)
        title = c.value(.title, "")
        author = (try? c.decodeIfPresent(String.self, forKey: .author)) ?? nil
        added_at = c.value(.added_at, 0)
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(feed, forKey: .feed)
        try c.encode(title, forKey: .title)
        try c.encode(author, forKey: .author)
        try c.encode(added_at, forKey: .added_at)
    }
}

/// How far you got in an episode (synced; never deleted).
struct EpisodeProgress: Codable, Equatable {
    var pos_s: Double
    var done: Bool
    var at: Double
}

/// Key for an episode in `episodes`: the feed URL, a "|", then the episode's guid.
func episodeKey(_ feed: String, _ guid: String) -> String { "\(feed)|\(guid)" }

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
    /// Favourite radio stations, newest first.
    var stations: [SavedStation]?
    /// Podcasts you follow, newest first.
    var podcasts: [PodcastSub]?
    /// Episode progress by `episodeKey(feed, guid)`.
    var episodes: [String: EpisodeProgress]?
    /// Plays that counted, newest first (at most `historyMax`). Never in decoy mode.
    var history: [HistoryEntry]?
    /// "Delete history everywhere": plays at or before this time (ms) are dropped on every device.
    var history_cleared_at: Int64?
    /// This device only: what you searched for, newest first (see SearchHistory.swift). Never in decoy mode.
    var searches: [SearchEntry]?

    init() {}

    enum CodingKeys: String, CodingKey { case v, settings, likes, playlists, show, clock, profileT, sync, backups, plays, log, stations, podcasts, episodes, history, history_cleared_at, searches }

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
        stations = (try? c.decodeIfPresent([SavedStation].self, forKey: .stations)) ?? nil
        podcasts = (try? c.decodeIfPresent([PodcastSub].self, forKey: .podcasts)) ?? nil
        episodes = (try? c.decodeIfPresent([String: EpisodeProgress].self, forKey: .episodes)) ?? nil
        history = (try? c.decodeIfPresent([HistoryEntry].self, forKey: .history)) ?? nil
        history_cleared_at = ((try? c.decodeIfPresent(Double.self, forKey: .history_cleared_at)) ?? nil).map { Int64($0) }
        searches = (try? c.decodeIfPresent([SearchEntry].self, forKey: .searches)) ?? nil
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

/// What a row shows next to the artist: format, source and licence, or station details.
func trackFormat(_ t: Track) -> String {
    if let e = t.external { return "\(e.source) · \(e.license)" }
    if let r = t.radio { return ["Live radio", r.bitrate.map { "\($0) kbps" } ?? r.codec].compactMap { $0 }.joined(separator: " · ") }
    if let p = t.podcast { return p.show }
    return formatFormat(t)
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

/// The site a song's source link is on ("YouTube", "SoundCloud"…, or its host name), as the server names it.
func sourceName(_ url: String) -> String {
    guard var host = URL(string: url.trimmingCharacters(in: .whitespaces))?.host?.lowercased() else { return "" }
    if host.hasPrefix("www.") { host.removeFirst(4) }
    if host.hasPrefix("m.") { host.removeFirst(2) }
    if host.hasPrefix("music.youtube.") { return "YouTube Music" }
    let sites: [(String, String)] = [
        ("youtube.com", "YouTube"), ("youtu.be", "YouTube"), ("soundcloud.com", "SoundCloud"), ("snd.sc", "SoundCloud"),
        ("bandcamp.com", "Bandcamp"), ("vimeo.com", "Vimeo"), ("mixcloud.com", "Mixcloud"), ("audiomack.com", "Audiomack"),
        ("archive.org", "Internet Archive"), ("jamendo.com", "Jamendo"), ("freemusicarchive.org", "Free Music Archive"),
        ("nicovideo.jp", "Niconico"), ("bilibili.com", "Bilibili"), ("tiktok.com", "TikTok"), ("twitch.tv", "Twitch"),
    ]
    return sites.first { host == $0.0 || host.hasSuffix("." + $0.0) }?.1 ?? host
}
