import Foundation

// Settings › Services: the outside services your library can use, each with
// its own switch and settings. Every one goes through your server, and every
// lookup is listed under Privacy. Same rules as the desktop and Android apps
// (apps/android/.../data/Services.kt).

/// What you chose for one service. Missing values use the defaults.
struct ServicePrefs: Codable, Equatable {
    /// In your list of services (false after Remove; Add a service brings it back).
    var added = true
    var on = true
    /// Include it when you search.
    var search = true
    /// Let it fill shelves on Home.
    var home = true
    /// A developer app's client ID and secret, for services that need one (Spotify, SoundCloud).
    var clientId = ""
    var clientSecret = ""

    init(added: Bool = true, on: Bool = true) {
        self.added = added
        self.on = on
    }

    enum CodingKeys: String, CodingKey { case added, on, search, home, clientId, clientSecret }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        added = ((try? c.decodeIfPresent(Bool.self, forKey: .added)) ?? nil) ?? true
        on = ((try? c.decodeIfPresent(Bool.self, forKey: .on)) ?? nil) ?? true
        search = ((try? c.decodeIfPresent(Bool.self, forKey: .search)) ?? nil) ?? true
        home = ((try? c.decodeIfPresent(Bool.self, forKey: .home)) ?? nil) ?? true
        clientId = ((try? c.decodeIfPresent(String.self, forKey: .clientId)) ?? nil) ?? ""
        clientSecret = ((try? c.decodeIfPresent(String.self, forKey: .clientSecret)) ?? nil) ?? ""
    }

    var hasKey: Bool {
        !clientId.trimmingCharacters(in: .whitespaces).isEmpty && !clientSecret.trimmingCharacters(in: .whitespaces).isEmpty
    }
}

/// A service FluidMusic can use.
struct Service: Identifiable, Equatable {
    let id: String
    let name: String
    /// One line on what it's for.
    let line: String
    /// What it does, in a sentence or two.
    let what: String
    /// What leaves your device when it's used.
    let sends: String
    let caps: [String]
    /// Tile colour, as "#RRGGBB".
    let color: String
    var searchable = false
    var homeShelves = false
    /// Needs a client ID and secret: where to get one, or nil.
    var keyHelp: String?
    /// Off and out of your list until you add it.
    var optIn = false
}

enum ServiceIds {
    static let free = "free"
    static let radio = "radio"
    static let podcasts = "podcasts"
    static let lyrics = "lyrics"
    static let details = "details"
    static let youtube = "youtube"
    static let spotify = "spotify"
    static let soundcloud = "soundcloud"
}

let allServices: [Service] = [
    Service(id: ServiceIds.free, name: "Free music", line: "Jamendo, ccMixter, Internet Archive",
            what: "Free and Creative Commons songs you can play and download into your library, with the license saved in the tags. Also adds songs you don't have yet to your mixes and New to you.",
            sends: "The words you type in Search, and genre and artist names for suggestions. Never what you play or who you are.",
            caps: ["Search", "Play", "Download"], color: "#34C759", searchable: true, homeShelves: true),
    Service(id: ServiceIds.radio, name: "Radio Browser", line: "Over 40,000 internet radio stations",
            what: "Live internet radio from the free Radio Browser directory. Free, with nothing to set up.",
            sends: "The station names and genres you look for. Stations play through your server.",
            caps: ["Radio", "Search"], color: "#FF9F0A", searchable: true, homeShelves: true),
    Service(id: ServiceIds.podcasts, name: "Podcasts", line: "Any podcast, or any RSS feed",
            what: "Find shows, follow them and play their episodes. New episodes show up on their own.",
            sends: "The words you search for and the feeds you follow.",
            caps: ["Play", "Search"], color: "#BF5AF2"),
    Service(id: ServiceIds.lyrics, name: "LRCLIB", line: "Synced lyrics",
            what: "Looks up lyrics when a song doesn't have them in its file, synced to the music when it can.",
            sends: "The title, artist, album and length of the song.",
            caps: ["Lyrics"], color: "#0A84FF"),
    Service(id: ServiceIds.details, name: "Song details", line: "MusicBrainz, iTunes, Deezer and more",
            what: "Finds the right title, artist, album, year and track number for a song when you edit its details.",
            sends: "The artist and title you search for, only when you tap Search.",
            caps: ["Metadata"], color: "#30D158"),
    Service(id: ServiceIds.youtube, name: "YouTube", line: "Songs, live sessions and covers",
            what: "Finds songs on YouTube from its public search page, with no account or key. They play in FluidMusic's player: your server downloads just the sound for a while (with the YouTube downloader turned on), and nothing is added to your library unless you save it. YouTube's terms don't allow reading its pages this way, and it can stop working when YouTube changes them.",
            sends: "The words you type in Search. To rank what it finds, the names of the artists you play most, to Deezer (to find artists that sound like them).",
            caps: ["Search", "Play"], color: "#FF453A", searchable: true),
    Service(id: ServiceIds.spotify, name: "Spotify", line: "Spotify's catalogue",
            what: "Finds songs on Spotify with its official search. Play the preview in Spotify's player, or let FluidMusic find a copy in your library or free music. Audio isn't downloaded.",
            sends: "The words you type in Search, with your app's client ID.",
            caps: ["Search", "Preview"], color: "#1DB954", searchable: true,
            keyHelp: "Make a free app at developer.spotify.com/dashboard (any name, any redirect address), then copy its Client ID and Client secret here. No Spotify Premium needed.",
            optIn: true),
    Service(id: ServiceIds.soundcloud, name: "SoundCloud", line: "Tracks artists share publicly",
            what: "Finds tracks on SoundCloud with its official search. They play in SoundCloud's own player inside FluidMusic.",
            sends: "The words you type in Search, with your app's client ID.",
            caps: ["Search", "Play"], color: "#FF7700", searchable: true,
            keyHelp: "Register an app at soundcloud.com/you/apps, then copy its Client ID and Client secret here.",
            optIn: true),
]

func serviceOf(_ id: String) -> Service? { allServices.first { $0.id == id } }

extension Settings {
    /// Your choices for `id`. Free music and lyrics keep their older switches, so they stay in sync with other devices.
    func prefs(_ id: String) -> ServicePrefs {
        var p = self.services[id] ?? (serviceOf(id)?.optIn == true ? ServicePrefs(added: false, on: false) : ServicePrefs())
        if id == ServiceIds.free { p.on = discover }
        if id == ServiceIds.lyrics { p.on = lyricsOnline }
        return p
    }

    /// In your list, switched on, and with its key if it needs one.
    func usable(_ id: String) -> Bool {
        let p = prefs(id)
        return p.added && p.on && (serviceOf(id)?.keyHelp == nil || p.hasKey)
    }

    func inSearch(_ id: String) -> Bool { usable(id) && prefs(id).search }
    func onHome(_ id: String) -> Bool { usable(id) && prefs(id).home }

    /// Changes your choices for `id`.
    mutating func setService(_ id: String, _ f: (inout ServicePrefs) -> Void) {
        var p = prefs(id)
        f(&p)
        self.services[id] = p
        if id == ServiceIds.free { discover = p.on }
        if id == ServiceIds.lyrics { lyricsOnline = p.on }
    }

    var addedServices: [Service] { allServices.filter { prefs($0.id).added } }
    var servicesToAdd: [Service] { allServices.filter { !prefs($0.id).added } }
}

// MARK: YouTube, Spotify and SoundCloud search (server external.rs)

struct ExternalKey: Codable, Equatable {
    var client_id: String
    var client_secret: String
}

struct ExternalRequest: Codable, Equatable {
    var q: String
    var youtube = false
    var spotify: ExternalKey?
    var soundcloud: ExternalKey?
    /// Artists you play most, and artists that sound like them: your server ranks their songs a little higher and sends them nowhere.
    var taste: [String]?
    var alike: [String]?
    /// Look for playlists too (an older server finds none).
    var playlists: Bool?
}

struct SimilarRequest: Codable, Equatable {
    var artists: [String]
    var skip: [String] = []
}

struct SimilarArtist: Codable, Equatable {
    var name: String
}

struct SimilarResult: Codable {
    var artists: [SimilarArtist] = []
    var lookups: [Lookup] = []
}

/// A YouTube video your server streams to the app (server watch.rs).
struct WatchStream: Codable, Equatable {
    var id: String
    /// False when YouTube only offered sound.
    var video: Bool
    var mime: String
    var title: String?
    var duration_ms: Int?
}

struct ExternalHit: Codable, Identifiable, Equatable {
    var service: String
    var id: String
    var title: String
    var artist: String?
    var duration_ms: Int64?
    var image: String?
    var url: String
    var embed: String?

    /// A YouTube result as a song for the player (id `yt-<video>` on the server):
    /// your server downloads just the sound for a while (server listen.rs).
    var youtubeTrack: Track {
        Suggestion(id: "yt-\(id)", title: title, artist: artist ?? "YouTube", source: "YouTube", license: "Not saved",
                   duration_ms: duration_ms ?? 0, page: url, genres: [], because: "From YouTube", has_cover: true).track
    }

    /// This as the song Song info shows. Only for showing: nothing plays it.
    var infoTrack: Track {
        var t = Suggestion(id: "info-\(service)-\(id)", title: title, artist: artist ?? "", source: externalNames[service] ?? service, license: "",
                           duration_ms: duration_ms ?? 0, page: url, genres: [], because: "", has_cover: false).track
        t.artist = artist
        t.codec = ""
        return t
    }

    /// Search words that find a copy of this in your library or free music.
    var copyQuery: String {
        let a = artist?.split(separator: ",").first.map(String.init)
        var t = title
        if let r = t.range(of: " (") { t = String(t[..<r.lowerBound]) }
        if let r = t.range(of: " [") { t = String(t[..<r.lowerBound]) }
        return [a, t].compactMap { $0 }.joined(separator: " ").trimmingCharacters(in: .whitespaces)
    }
}

/// What YouTube or SoundCloud says about a song's page, for Song info (server source.rs).
struct OnlineAbout: Codable, Equatable {
    /// The page's whole title.
    var title: String?
    /// The song's own name, when the site has it apart from the title.
    var track: String?
    var artist: String?
    /// Who put it up.
    var channel: String?
    var album: String?
    var genre: String?
    /// YYYY-MM-DD, or just the year.
    var released: String?
    var uploaded: String?
    var plays: Int64?
    var duration_ms: Int64?
    var description: String?
}

struct AboutResult: Codable { var about: OnlineAbout; var lookups: [Lookup] }

/// Whether the server can say more about this page (YouTube and SoundCloud).
func hasAbout(_ page: String?) -> Bool {
    guard let page else { return false }
    return ["YouTube", "YouTube Music", "SoundCloud"].contains(sourceName(page))
}

struct ExternalSource: Codable, Equatable {
    var service: String
    var found: Int?
    var error: String?
}

/// A playlist found on a service.
struct ExternalPlaylist: Codable, Identifiable, Hashable {
    var service: String
    var id: String
    var title: String
    /// Who made it.
    var owner: String?
    /// How many songs, when the service says.
    var count: Int?
    var image: String?
    var url: String
    /// The service's player for the whole playlist.
    var embed: String?

    var line: String {
        ["Playlist", owner, externalNames[service] ?? service, count.map { $0 == 1 ? "1 song" : "\($0) songs" }].compactMap { $0 }.joined(separator: " · ")
    }
}

/// Which playlist's songs to read; Spotify and SoundCloud need your key.
struct PlaylistRequest: Codable, Equatable {
    var service: String
    var id: String
    var key: ExternalKey?
}

/// What's in a playlist found online.
struct OnlinePlaylist: Codable {
    var title: String?
    var owner: String?
    /// How many songs the service says it has.
    var count: Int?
    var songs: [ExternalHit]
    /// It has more songs than were read.
    var more: Bool?
    var lookups: [Lookup]?
}

/// Why a playlist's songs didn't come, in words.
func whyNoSongs(_ e: Error) -> String {
    if let a = e as? ApiError, a.status == 404 || a.status == 405 {
        return "Your server needs an update before it can show the songs in a playlist."
    }
    return e.localizedDescription
}

/// Whether every typed word is in a name (any case, accents ignored).
func nameMatches(_ name: String, _ q: String) -> Bool {
    func fold(_ s: String) -> String { s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil) }
    let words = fold(q).split(whereSeparator: \.isWhitespace)
    let n = fold(name)
    return !words.isEmpty && words.allSatisfy { n.contains($0) }
}

struct ExternalResult: Codable {
    var results: [ExternalHit] = []
    /// Only when asked for; an older server sends none.
    var playlists: [ExternalPlaylist]?
    var sources: [ExternalSource] = []
    var lookups: [Lookup] = []
}

let externalNames = [ServiceIds.youtube: "YouTube", ServiceIds.spotify: "Spotify", ServiceIds.soundcloud: "SoundCloud"]

extension Settings {
    func playlistRequest(_ p: ExternalPlaylist) -> PlaylistRequest {
        let x = prefs(p.service)
        let id = x.clientId.trimmingCharacters(in: .whitespaces), secret = x.clientSecret.trimmingCharacters(in: .whitespaces)
        return PlaylistRequest(service: p.service, id: p.id, key: id.isEmpty || secret.isEmpty ? nil : ExternalKey(client_id: id, client_secret: secret))
    }

    /// What to ask for with these settings, or nil when none of the three is usable.
    func externalRequest(_ q: String) -> ExternalRequest? {
        func key(_ id: String) -> ExternalKey? {
            guard inSearch(id) else { return nil }
            let p = prefs(id)
            return ExternalKey(client_id: p.clientId.trimmingCharacters(in: .whitespaces), client_secret: p.clientSecret.trimmingCharacters(in: .whitespaces))
        }
        let r = ExternalRequest(q: q.trimmingCharacters(in: .whitespaces), youtube: inSearch(ServiceIds.youtube),
                                spotify: key(ServiceIds.spotify), soundcloud: key(ServiceIds.soundcloud))
        return r.q.count >= 2 && (r.youtube || r.spotify != nil || r.soundcloud != nil) ? r : nil
    }
}
