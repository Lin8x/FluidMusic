import Foundation

// "All songs" on an artist's page: everything they released (from Deezer,
// through your server) together with the songs of theirs you have and the ones
// found on your services, as one list to sort and filter. The same rules as
// the desktop app's artistCatalogue.ts and Android's ArtistCatalogue.kt.

/// One song in an artist's catalogue. `artist` is someone else when they're a guest on it.
struct CatalogueSong: Codable, Hashable {
    var title: String
    var artist: String
    /// The single, EP or album it's on.
    var release: String
    /// The day that release came out, as YYYY-MM-DD.
    var date: String
    var duration_ms: Int64?
    /// How much it's played on Deezer: higher is more.
    var rank: Int64
    var image: String
    /// Its page on Deezer.
    var url: String
}

struct ArtistSongsRequest: Codable {
    var name: String
    var from: Int
}

/// A part of an artist's catalogue; `next` is where to go on, nil when that's all.
struct ArtistSongsPart: Codable {
    var songs: [CatalogueSong]
    var next: Int?
    var lookups: [Lookup]
}

/// One song on the list, and every way there is to play it.
struct ArtistSong: Identifiable {
    var id: String
    var title: String
    var artist: String?
    /// The release it first came out on.
    var release: String?
    /// When it came out: YYYY-MM-DD, only the year for some of your own songs, "" when nobody says.
    var date: String
    var duration_ms: Int64?
    /// How much it's played on Deezer; 0 when not known.
    var rank: Int64 = 0
    var image: String?
    /// Your copy.
    var mine: Track?
    /// A free copy.
    var free: Track?
    /// Where it plays on your services.
    var hit: ExternalHit?
    /// What the catalogue says, to find it on your services.
    var song: CatalogueSong?
}

enum SongSort: String, CaseIterable { case newest = "Newest", oldest = "Oldest", played = "Most played", title = "A to Z" }
enum SongShow: String, CaseIterable { case all = "All", new = "Songs I don't have", mine = "In my library" }

struct SongFilter: Equatable {
    /// Words to find in the title, artist, release or year.
    var words = ""
    var sort = SongSort.newest
    var show = SongShow.all
    /// Leave out remixes, live recordings and the like.
    var originals = false
    /// Only instrumentals, none of them, or both.
    var vocals = Vocals.all
}

private extension String {
    func dropping(_ pattern: String, with t: String = "") -> String {
        replacingOccurrences(of: pattern, with: t, options: [.regularExpression, .caseInsensitive])
    }
}

private func parts(_ pattern: String, _ s: String) -> [(range: Range<String.Index>, inner: String)] {
    guard let r = try? NSRegularExpression(pattern: pattern) else { return [] }
    return r.matches(in: s, range: NSRange(s.startIndex..., in: s)).compactMap { m in
        guard let whole = Range(m.range, in: s), let inner = Range(m.range(at: 1), in: s) else { return nil }
        return (whole, String(s[inner]))
    }
}

private let notWord = "[^\\p{L}\\p{N}]+"
private let noise = "\\b(official|music|video|audio|lyrics?|visuali[sz]er|hd|hq|4k|1080p|720p|explicit|clean|mv|m/v|remaster(ed)?|full|song|single|topic|vevo|color coded|with|ft|feat|prod|by|from)\\b"

/// A title without its guests: "Low Tide (feat. Okon)" and "Low Tide" are one song.
func withoutGuests(_ title: String) -> String {
    title.dropping("\\s*[(\\[]\\s*(feat|ft|featuring|with)\\b[^)\\]]*[)\\]]").dropping("\\s+(feat|ft)\\.?\\s.*$").trimmingCharacters(in: .whitespaces)
}

/// A song's name for comparing: folded, without its guests or brackets that only say "Official Video" and the like.
func songKey(_ title: String) -> String {
    var t = fold(withoutGuests(title))
    for p in parts("[(\\[]([^)\\]]*)[)\\]]", t).reversed() {
        let left = p.inner.dropping("\\d+", with: " ").dropping(noise, with: " ").dropping(notWord)
        t.replaceSubrange(p.range, with: left.isEmpty ? " " : " \(p.inner) ")
    }
    t = t.dropping("\\s+-\\s+(\\d{4}\\s+)?remaster(ed)?(\\s+\\d{4})?(\\s+version)?\\s*$").dropping("\\s+-\\s+official\\s+(music\\s+)?(video|audio)\\s*$")
    let key = t.dropping(notWord, with: " ").trimmingCharacters(in: .whitespaces)
    return key.isEmpty ? title.trimmingCharacters(in: .whitespaces).lowercased() : key
}

/// The song's own name in a result: YouTube often puts "Artist - Song" in the title.
func songName(_ title: String) -> String {
    guard let r = title.range(of: "\\s+[-–—]\\s+", options: .regularExpression), r.lowerBound > title.startIndex, r.upperBound < title.endIndex else { return title }
    return String(title[r.upperBound...])
}

/// The result that is this song: by the artist, with the same name, and about as long.
func matchHit(_ s: CatalogueSong, _ hits: [ExternalHit]) -> ExternalHit? {
    let want = songKey(s.title)
    return hits.first { h in
        guard foundIsBy(s.artist, artist: h.artist, title: h.title), songKey(h.title) == want || songKey(songName(h.title)) == want else { return false }
        guard let a = h.duration_ms, let b = s.duration_ms, a > 0, b > 0 else { return true }
        return abs(a - b) <= 45_000
    }
}

/// Whether the title says it's a remix, a live recording or another version of a song.
func isVersion(_ title: String) -> Bool {
    let t = fold(title).lowercased()
    var said = parts("[(\\[]([^)\\]]*)[)\\]]", t).map(\.inner)
    said += parts("\\s[-–—]\\s+(.*)$", t).map(\.inner)
    let words = "\\b(live|remix(ed)?|rmx|mix|edit|acoustic|instrumental|karaoke|demo|sped up|slowed|a ?cappella|unplugged|dub)\\b"
    return said.contains { $0.replacingOccurrences(of: "original mix", with: "").range(of: words, options: .regularExpression) != nil }
}

/// Names many different songs of one artist have: only the same length makes them the same song.
private let common: Set<String> = ["intro", "outro", "interlude", "skit", "prelude", "untitled", "bonus track"]

/// The list, each song once. A song on several releases counts from the first
/// one, so a reissue doesn't make an old song new. `owned` are your songs by
/// the artist.
func artistSongs(_ catalogue: [CatalogueSong], owned: [Track], hits: [ExternalHit], free: [Track]) -> [ArtistSong] {
    var keys: [String: String] = [:]
    func key(_ title: String) -> String {
        if let k = keys[title] { return k }
        let k = songKey(title)
        keys[title] = k
        return k
    }
    func id(_ title: String, _ ms: Int64?) -> String {
        let k = key(title)
        return common.contains(k) ? "\(k) \(((ms ?? 0) + 2500) / 5000)" : k
    }

    var list: [ArtistSong] = []
    var at: [String: Int] = [:]
    func add(_ x: ArtistSong) {
        guard at[x.id] == nil else { return }
        at[x.id] = list.count
        list.append(x)
    }
    for s in catalogue {
        let k = id(s.title, s.duration_ms)
        if let i = at[k] {
            let rank = max(list[i].rank, s.rank)
            if s.date < list[i].date {
                list[i] = ArtistSong(id: k, title: s.title, artist: s.artist, release: s.release, date: s.date, duration_ms: s.duration_ms, image: s.image, song: s)
            }
            list[i].rank = rank
        } else {
            add(ArtistSong(id: k, title: s.title, artist: s.artist, release: s.release, date: s.date, duration_ms: s.duration_ms, rank: s.rank, image: s.image, song: s))
        }
    }

    var own: [String: Track] = [:]
    for t in owned where own[id(t.title ?? "", t.duration_ms)] == nil { own[id(t.title ?? "", t.duration_ms)] = t }
    var found: [String: [ExternalHit]] = [:]
    for h in hits { for k in Set([key(h.title), key(songName(h.title))]) { found[k, default: []].append(h) } }
    var used = Set<Int64>()
    for i in list.indices {
        if let mine = own[list[i].id] {
            list[i].mine = mine
            used.insert(mine.id)
        } else if let s = list[i].song, let some = found[key(s.title)] {
            list[i].hit = matchHit(s, some)
        }
    }

    // Yours that the catalogue doesn't have.
    for t in owned where !used.contains(t.id) {
        add(ArtistSong(id: "mine:\(t.id)", title: t.displayTitle, artist: t.artist, release: t.album, date: t.year.map { $0 > 0 ? String($0) : "" } ?? "",
                       duration_ms: t.duration_ms, mine: t))
    }
    for t in free {
        if let i = at[id(t.displayTitle, t.duration_ms)] {
            if list[i].mine == nil && list[i].free == nil { list[i].free = t }
        } else if own[id(t.displayTitle, t.duration_ms)] == nil {
            add(ArtistSong(id: "free:\(t.external?.id ?? String(t.id))", title: t.displayTitle, artist: t.artist, release: nil, date: "", duration_ms: t.duration_ms, free: t))
        }
    }
    // Only what isn't another video of a song that's there already.
    var once = Set<String>()
    for h in hits {
        let ids = [id(h.title, h.duration_ms), id(songName(h.title), h.duration_ms)]
        if ids.contains(where: { at[$0] != nil || own[$0] != nil }) || !once.insert(ids[1]).inserted { continue }
        add(ArtistSong(id: "\(h.service):\(h.id)", title: h.title, artist: h.artist, release: nil, date: "", duration_ms: h.duration_ms, image: h.image, hit: h))
    }
    return list
}

extension ArtistSong {
    /// How to download this one, or nil when you have it or it's only on a free music site.
    var toGet: SongToGet? {
        if mine != nil { return nil }
        let page = hit.flatMap { $0.canSave ? $0.url : nil }
        if page == nil && song == nil { return nil }
        return SongToGet(title: title, artist: artist, ms: duration_ms, url: page, page: song?.url)
    }
}

/// Everything on the list you don't have, newest first; `originals` leaves out remixes, live recordings and the like.
func allToGet(_ list: [ArtistSong], originals: Bool) -> [SongToGet] {
    pickSongs(list, SongFilter(originals: originals)).compactMap(\.toGet)
}

/// The songs that pass the filter, in the order picked. Ones without a date (or plays) go last.
func pickSongs(_ list: [ArtistSong], _ f: SongFilter) -> [ArtistSong] {
    let words = fold(f.words).lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
    let out = list.filter { x in
        if f.show == .mine && x.mine == nil { return false }
        if f.show == .new && x.mine != nil { return false }
        if f.originals && isVersion(x.title) { return false }
        if f.vocals != .all && !f.vocals.fits(x.instrumental) { return false }
        if words.isEmpty { return true }
        let hay = fold("\(x.title) \(x.artist ?? "") \(x.release ?? "") \(x.date.prefix(4))").lowercased()
        return words.allSatisfy { hay.contains($0) }
    }
    // Songs that tie keep the order they came in.
    return out.enumerated().sorted { a, b in
        let (x, y) = (a.element, b.element)
        switch f.sort {
        case .title:
            let c = x.title.localizedStandardCompare(y.title)
            return c == .orderedSame ? a.offset < b.offset : c == .orderedAscending
        case .played:
            if x.rank != y.rank { return x.rank > y.rank }
            return x.date == y.date ? a.offset < b.offset : x.date > y.date
        case .oldest:
            if x.date == y.date { return a.offset < b.offset }
            if x.date.isEmpty || y.date.isEmpty { return y.date.isEmpty }
            return x.date < y.date
        case .newest:
            return x.date == y.date ? a.offset < b.offset : x.date > y.date
        }
    }.map(\.element)
}

/// "Nov 20, 2026", or only the year when that's all there is.
func cameOut(_ date: String) -> String {
    let p = date.split(separator: "-").compactMap { Int($0) }
    guard p.count == 3, let d = Calendar(identifier: .gregorian).date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12)) else { return date }
    return d.formatted(date: .abbreviated, time: .omitted)
}
