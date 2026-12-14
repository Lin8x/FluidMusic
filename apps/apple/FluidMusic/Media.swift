import Foundation
import Observation

// Lyrics, internet radio and podcasts through your server (same rules as the
// web app: apps/desktop/src/lib/lyrics.ts, radio.ts and podcasts.ts). Every
// lookup the server makes goes into the Privacy log, and nothing is looked up
// in decoy mode.

// MARK: - Server models

struct Lyrics: Codable, Equatable {
    /// LRC text with [mm:ss.xx] times.
    var synced: String?
    var plain: String?
    /// "file", "LRCLIB", or the name of the lyrics plugin that found them.
    var source: String?
}

struct LyricsResult: Codable { var lyrics: Lyrics?; var lookups: [Lookup] }

struct Station: Codable, Identifiable, Equatable {
    /// Server id for /api/radio/stream/{id} (expires after a day).
    var id: String
    var uuid: String
    var name: String
    var tags: [String]
    var country: String?
    var codec: String?
    var bitrate: Int?
    var homepage: String?
    var image: String?
}

struct StationsResult: Codable { var stations: [Station]; var lookups: [Lookup] }
struct StationResult: Codable { var station: Station; var lookups: [Lookup] }

struct PodcastHit: Codable, Identifiable {
    var title: String
    var author: String?
    var feed: String
    var image: String?
    var id: String { feed }
}

struct PodcastSearchResult: Codable { var podcasts: [PodcastHit]; var lookups: [Lookup] }

struct Episode: Codable, Identifiable, Equatable {
    var guid: String
    /// Server id for /api/podcasts/stream/{id}.
    var id: String
    var title: String
    /// Publication date as the feed gives it (usually RFC 2822).
    var published: String?
    var duration_s: Double?
    var description: String?
    var mime: String?
}

struct Feed: Codable, Equatable {
    var title: String
    var author: String?
    var description: String?
    var image: String?
    var link: String?
    var episodes: [Episode]
}

struct FeedResult: Codable { var feed: Feed; var lookups: [Lookup] }

/// An episode's date, or nil when it can't be read (RFC 2822 or ISO 8601).
func publishedDate(_ p: String?) -> Date? {
    guard let p = p?.trimmingCharacters(in: .whitespaces), !p.isEmpty else { return nil }
    if let secs = Double(p) { return Date(timeIntervalSince1970: secs) }
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    for format in ["EEE, d MMM yyyy HH:mm:ss Z", "EEE, d MMM yyyy HH:mm:ss zzz", "d MMM yyyy HH:mm:ss Z", "EEE, d MMM yyyy HH:mm Z", "yyyy-MM-dd"] {
        f.dateFormat = format
        if let d = f.date(from: p) { return d }
    }
    return ISO8601DateFormatter().date(from: p)
}

/// Feed descriptions are often HTML: show them as plain text.
func plainText(_ html: String?) -> String {
    guard let html, !html.isEmpty else { return "" }
    var out = ""
    var inTag = false
    for ch in html {
        if ch == "<" { inTag = true; out.append(" "); continue }
        if ch == ">" { inTag = false; continue }
        if !inTag { out.append(ch) }
    }
    let entities = ["&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&apos;": "'", "&nbsp;": " ", "&#8217;": "’", "&#8220;": "“", "&#8221;": "”"]
    for (k, v) in entities { out = out.replacingOccurrences(of: k, with: v) }
    return out.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
}

/// Looks like a feed link someone pasted.
func looksLikeUrl(_ s: String) -> Bool {
    let t = s.trimmingCharacters(in: .whitespaces).lowercased()
    guard t.hasPrefix("http://") || t.hasPrefix("https://"), !t.contains(" ") else { return false }
    let rest = t.drop(while: { $0 != "/" }).dropFirst(2)
    return rest.contains(".") && rest.count >= 3
}

// MARK: - The Privacy log

@MainActor
extension AppModel {
    /// Adds lookups made by your server to the Privacy log, newest first.
    func logLookups(_ lookups: [Lookup], via: String = "your server") {
        guard !lookups.isEmpty else { return }
        update { d in
            var c = d
            let entries = lookups.map { LogEntry(at: Double($0.at) * 1000, to: "\($0.to) (through \(via))", what: $0.what) }
            c.log = Array((entries + (d.log ?? [])).prefix(200))
            return c
        }
    }
}

// MARK: - Lyrics

enum LyricsState: Equatable {
    case loading
    case missing(online: Bool)
    case error
    case ok(Lyrics, synced: [LrcLine]?, plain: [String]?)
}

/// Lyrics for library songs: from the file, or from LRCLIB through your server
/// when "Find lyrics online" is on (never in decoy mode).
@MainActor
@Observable
final class LyricsEngine {
    private var cache: [String: LyricsState] = [:]
    @ObservationIgnored private let app: AppModel

    init(app: AppModel) { self.app = app }

    /// Online lookups are allowed right now.
    var online: Bool { app.settings.lyricsOnline && !app.inDecoy }

    private func key(_ t: Track, _ online: Bool) -> String { "\(app.api?.conn.url ?? "")|\(t.id)|\(online ? 1 : 0)" }

    /// The lyrics state for a track (nil until asked for, or not a library song).
    func state(_ t: Track?) -> LyricsState? {
        guard let t, t.isLibrary else { return nil }
        return cache[key(t, online)]
    }

    func load(_ t: Track) async {
        guard let a = app.api, t.isLibrary else { return }
        let online = self.online
        let k = key(t, online)
        if let cur = cache[k], cur != .error { return }
        cache[k] = .loading
        do {
            let r = try await a.lyrics(t.id, online: online)
            app.logLookups(r.lookups)
            var found = r.lyrics
            // Nothing in the file or on LRCLIB: ask the lyrics plugins.
            if found == nil, online, let title = t.title, !title.isEmpty, let artist = t.artist, !artist.isEmpty,
               let p = try? await a.pluginLyrics(title: title, artist: artist) {
                app.logLookups(p.lookups)
                if let text = p.lyrics, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    found = Lyrics(synced: nil, plain: text, source: p.source ?? "a plugin")
                }
            }
            guard let l = found else {
                cache[k] = .missing(online: online)
                return
            }
            let synced = l.synced.map(parseLrc) ?? []
            let plain = l.plain.map(plainLines)
            if !synced.isEmpty || (plain?.contains { !$0.isEmpty } ?? false) {
                cache[k] = .ok(l, synced: synced.isEmpty ? nil : synced, plain: plain)
            } else {
                cache[k] = .missing(online: online)
            }
        } catch {
            cache[k] = .error
        }
    }

    /// "From the file", "Synced lyrics from LRCLIB", "Lyrics from LRCLIB".
    static func source(_ st: LyricsState?) -> String {
        guard let st, case let .ok(l, synced, _) = st else { return "" }
        if l.source == "file" { return "From the file" }
        if let s = l.source, s != "LRCLIB" { return "Lyrics from \(s)" }
        return synced != nil ? "Synced lyrics from LRCLIB" : "Lyrics from LRCLIB"
    }
}

// MARK: - Radio

/// Genre chips: label → Radio Browser tag.
struct RadioGenre: Identifiable {
    let label: String
    let tag: String
    var id: String { tag }
}

let RADIO_GENRES: [RadioGenre] = [
    RadioGenre(label: "Jazz", tag: "jazz"), RadioGenre(label: "Rock", tag: "rock"), RadioGenre(label: "Classical", tag: "classical"),
    RadioGenre(label: "News", tag: "news"), RadioGenre(label: "Lo-fi", tag: "lofi"), RadioGenre(label: "Pop", tag: "pop"),
    RadioGenre(label: "Electronic", tag: "electronic"), RadioGenre(label: "Ambient", tag: "ambient"),
    RadioGenre(label: "Hip hop", tag: "hiphop"), RadioGenre(label: "Folk", tag: "folk"), RadioGenre(label: "Talk", tag: "talk"),
]

extension Station {
    var saved: SavedStation {
        SavedStation(uuid: uuid, name: name, tags: tags, country: country, codec: codec, bitrate: bitrate, homepage: homepage,
                     added_at: Date().timeIntervalSince1970 * 1000)
    }

    /// A station as something the player can play.
    var track: Track {
        Track(id: negId("radio:\(uuid)"), album_id: nil, artist_id: nil, title: name, artist: country ?? "Live radio", album: nil,
              album_artist: nil, track_no: nil, disc_no: nil, year: nil,
              genre: tags.isEmpty ? nil : tags.prefix(2).joined(separator: ", "), duration_ms: 0, codec: codec ?? "Stream",
              sample_rate: nil, bit_depth: nil, bitrate: bitrate, external: nil,
              radio: RadioRef(id: id, uuid: uuid, image: image, homepage: homepage, country: country, codec: codec, bitrate: bitrate, tags: tags))
    }
}

@MainActor
@Observable
final class RadioEngine {
    /// Images for saved stations, from the last time they were looked up.
    var images: [String: String] = [:]
    @ObservationIgnored private let app: AppModel
    @ObservationIgnored weak var player: Player?
    /// Server stream ids seen recently (they expire after a day).
    @ObservationIgnored private var fresh: [String: (Station, Date)] = [:]
    @ObservationIgnored private var cache: [String: ([Station], Date)] = [:]

    init(app: AppModel) { self.app = app }

    /// Radio may look things up: switched on in Services, connected, a profile is open, and this isn't decoy mode.
    var allowed: Bool { app.settings.usable(ServiceIds.radio) && !app.inDecoy && app.api != nil && app.active != nil }

    /// Your favourite stations (synced), newest first.
    var favourites: [SavedStation] { app.inDecoy ? [] : (app.viewData.stations ?? []) }

    func isFavourite(_ uuid: String) -> Bool { favourites.contains { $0.uuid == uuid } }

    func toggleFavourite(_ s: SavedStation) {
        guard !app.inDecoy else { return }
        let on = isFavourite(s.uuid)
        app.update { d in
            var c = d
            var list = d.stations ?? []
            if on {
                list.removeAll { $0.uuid == s.uuid }
            } else {
                var n = s
                n.added_at = app.now()
                list.insert(n, at: 0)
            }
            c.stations = list
            return c
        }
        app.showToast(on ? "\(s.name) removed from your favourites" : "\(s.name) added to your favourites")
    }

    private func remember(_ list: [Station]) {
        let now = Date()
        for s in list {
            fresh[s.uuid] = (s, now)
            if let img = s.image { images[s.uuid] = img }
        }
    }

    /// Plays a station live. Saved stations are looked up again by uuid first.
    func play(uuid: String, name: String) async {
        guard let a = app.api, allowed else { return }
        var st = fresh[uuid]
        if st == nil || Date().timeIntervalSince(st!.1) > 6 * 3600 {
            do {
                let r = try await a.radioStation(uuid)
                app.logLookups(r.lookups)
                remember([r.station])
                st = fresh[uuid]
            } catch {
                app.showToast("Can't play \(name) right now")
                return
            }
        }
        if let s = st?.0 { player?.play([s.track]) }
    }

    func play(_ s: Station) async {
        remember([s])
        await play(uuid: s.uuid, name: s.name)
    }

    /// Searches stations by text or genre (neither: popular stations). Cached for 10 minutes.
    func search(q: String?, tag: String?) async throws -> [Station] {
        guard let a = app.api, allowed else { return [] }
        let text = q?.trimmingCharacters(in: .whitespaces) ?? ""
        let k = "\(text.lowercased())|\(tag ?? "")"
        if let hit = cache[k], Date().timeIntervalSince(hit.1) < 600 { return hit.0 }
        let r = try await a.radioSearch(q: text.isEmpty ? nil : text, tag: tag, limit: 48)
        app.logLookups(r.lookups)
        remember(r.stations)
        cache[k] = (r.stations, Date())
        return r.stations
    }
}

// MARK: - Podcasts

enum FeedState {
    case loading
    case loaded(Feed, Date)
    case failed(String, Date)

    var feed: Feed? {
        if case let .loaded(f, _) = self { return f }
        return nil
    }
}

@MainActor
@Observable
final class PodcastEngine {
    /// Feeds fetched this session, by URL.
    var feeds: [String: FeedState] = [:]
    @ObservationIgnored private let app: AppModel
    @ObservationIgnored weak var player: Player?

    init(app: AppModel) { self.app = app }

    var allowed: Bool { app.settings.usable(ServiceIds.podcasts) && !app.inDecoy && app.api != nil && app.active != nil }
    var offText: String { app.inDecoy ? "Podcasts aren’t available in this mode." : "Podcasts are turned off. Turn them on in Settings › Services." }

    /// Shows you follow (synced), newest first.
    var subscriptions: [PodcastSub] { app.inDecoy ? [] : (app.viewData.podcasts ?? []) }

    func isFollowing(_ feed: String) -> Bool { subscriptions.contains { $0.feed == feed } }

    /// Fetches a show's feed (cached for 30 minutes unless forced).
    @discardableResult
    func loadFeed(_ url: String, force: Bool = false) async -> Feed? {
        guard let a = app.api, allowed else { return nil }
        switch feeds[url] {
        case .some(.loading): return nil
        case let .some(.loaded(f, at)) where !force && Date().timeIntervalSince(at) < 1800: return f
        default: break
        }
        feeds[url] = .loading
        do {
            let r = try await a.podcastFeed(url)
            app.logLookups(r.lookups)
            feeds[url] = .loaded(r.feed, Date())
            return r.feed
        } catch {
            let msg = (error as? ApiError)?.message ?? "That link isn’t a podcast feed FluidMusic can read."
            feeds[url] = .failed(msg, Date())
            return nil
        }
    }

    func search(_ q: String) async throws -> [PodcastHit] {
        let text = q.trimmingCharacters(in: .whitespaces)
        guard let a = app.api, allowed, !text.isEmpty else { return [] }
        let r = try await a.podcastSearch(text)
        app.logLookups(r.lookups)
        return r.podcasts
    }

    /// Follows a show. Without a title (a pasted link), the feed is read first to check it.
    @discardableResult
    func follow(_ feedUrl: String, title: String? = nil, author: String? = nil) async -> Bool {
        guard !app.inDecoy else { return false }
        let url = feedUrl.trimmingCharacters(in: .whitespaces)
        var name = title
        var by = author
        if name == nil {
            guard let f = await loadFeed(url) else {
                if case let .some(.failed(msg, _)) = feeds[url] {
                    app.showToast("Couldn’t read this show’s feed: \(msg)")
                } else {
                    app.showToast("That link isn’t a podcast feed FluidMusic can read.")
                }
                return false
            }
            name = f.title
            by = f.author
        }
        let show = name ?? url
        if !isFollowing(url) {
            let sub = PodcastSub(feed: url, title: show, author: by, added_at: app.now())
            app.update { d in
                var c = d
                c.podcasts = [sub] + (d.podcasts ?? []).filter { $0.feed != url }
                return c
            }
        }
        app.showToast("Following \(show)")
        return true
    }

    func unfollow(_ feedUrl: String) {
        let p = subscriptions.first { $0.feed == feedUrl }
        app.update { d in
            var c = d
            c.podcasts = (d.podcasts ?? []).filter { $0.feed != feedUrl }
            return c
        }
        if let p { app.showToast("Stopped following \(p.title)") }
    }

    func progress(_ feed: String, _ guid: String) -> EpisodeProgress? {
        app.viewData.episodes?[episodeKey(feed, guid)]
    }

    /// Marks an episode played or not played.
    func mark(_ feed: String, _ guid: String, done: Bool) {
        let k = episodeKey(feed, guid)
        let t = app.now()
        app.update { d in
            var c = d
            var e = d.episodes ?? [:]
            e[k] = EpisodeProgress(pos_s: done ? (e[k]?.pos_s ?? 0) : 0, done: done, at: t)
            c.episodes = e
            return c
        }
    }

    /// An episode as something the player can play.
    static func track(_ feedUrl: String, _ f: Feed, _ e: Episode) -> Track {
        let year = publishedDate(e.published).map { Calendar.current.component(.year, from: $0) }
        let codec = e.mime?.split(separator: "/").last.map { String($0).uppercased() } ?? "Audio"
        return Track(id: negId("podcast:\(feedUrl)|\(e.guid)"), album_id: nil, artist_id: nil, title: e.title, artist: f.title,
                     album: f.author, album_artist: f.author, track_no: nil, disc_no: nil, year: year, genre: nil,
                     duration_ms: Int64((e.duration_s ?? 0) * 1000), codec: codec, sample_rate: nil, bit_depth: nil, bitrate: nil,
                     external: nil,
                     podcast: EpisodeRef(id: e.id, feed: feedUrl, guid: e.guid, show: f.title, image: f.image, published: e.published))
    }

    func play(_ feedUrl: String, _ f: Feed, _ e: Episode) {
        player?.play([Self.track(feedUrl, f, e)])
    }

    struct Latest: Identifiable {
        let feedUrl: String
        let feed: Feed
        let ep: Episode
        var id: String { "\(feedUrl)|\(ep.guid)" }
    }

    /// Latest episodes across the shows you follow (from feeds loaded so far).
    var latest: [Latest] {
        var out: [Latest] = []
        for s in subscriptions {
            guard let f = feeds[s.feed]?.feed else { continue }
            for ep in f.episodes.prefix(5) { out.append(Latest(feedUrl: s.feed, feed: f, ep: ep)) }
        }
        let sorted = out.sorted {
            (publishedDate($0.ep.published) ?? .distantPast) > (publishedDate($1.ep.published) ?? .distantPast)
        }
        return Array(sorted.prefix(12))
    }
}
